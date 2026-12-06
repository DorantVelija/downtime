// The autopilot: keeps recovery time on your calendar by itself.
//
// Rules, in priority order:
//   1. Anything you touched wins. A block you removed ("declined") is never re-added; a
//      block you resized ("overridden") keeps your length and only follows its event if
//      the event moves.
//   2. Every upcoming event predicted at or above the drain threshold gets a buffer right
//      after it, sized by how draining it is, clipped so it never overlaps the next thing
//      on your calendar and never runs past 23:00.
//   3. Days the forecast says will end in the red (<40%) get an evening protected, if
//      nothing on that day is protected yet.
//   4. If an event stops being draining (you re-rated similar events, people changed, it
//      got shorter), the untouched auto-block for it is removed again.
//   5. Blocks are pushed to Google Calendar as private "Busy" events, and moved/removed
//      there too, so other people's invites actually see the time as taken.
import { db } from '../db/client.js';
import { getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { bufferReason } from '../people/traits.js';
import { computeWeek } from '../scoring/forecast.js';
import { getAutopilotSettings } from './settings.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { pushEventToGoogle, deleteEventFromGoogle, updateEventTimesOnGoogle, updateEventTextOnGoogle } from '../calendar/sync.js';
import { notify } from '../notifications.js';
import { chooseMethod, methodLabel, indoorAlternative, learnRecoveryMethods, METHODS } from '../learning/recoveryMethods.js';
import { rainDuring } from '../learning/weather.js';

/** What to do in the block, from how you said you recharge (Settings / the quiz): the one
 * that works best for you first once the app has learned it, otherwise taking turns; an
 * outdoor idea is skipped when rain is expected. Returns the method and the reason text. */
async function rechargeIdea(seed: number, slot: { start: string; end: string }): Promise<{ method: string | null; text: string }> {
  const pick = await chooseMethod(seed, slot.start, slot.end);
  return { method: pick.method, text: ` Recharge idea: ${methodLabel(pick.method)}${pick.note ? ` (${pick.note})` : ''}.` };
}

const blockDescription = (reason: string) =>
  `${reason}\n\nAdded automatically by Downtime. Delete it here or in the app to opt out; the app won't add it back.`;

export interface BlockRow {
  id: number;
  after_event_id: number;
  start: string;
  end: string;
  google_event_id: string | null;
  status: 'proposed' | 'accepted' | 'declined';
  origin: string;
  overridden: number;
  reason: string | null;
  kind: 'after_event' | 'protect_day';
  /** What it suggests doing ('nature' = a walk outside...). */
  method: string | null;
  weather_note: string | null;
}

const MIN_BLOCK_MIN = 30;
const LATEST_HOUR = 23; // don't schedule "me time" into the night; sleep covers that
const HYSTERESIS = 5; // % below threshold before an auto-block is taken away again

/** Bigger drain -> longer buffer. */
/** How you said you feel (tap, voice or the auto check-in), for the next 12 hours. */
export function setEnergyMood(level: number): void {
  db.prepare(
    "INSERT INTO app_settings (key, value) VALUES ('energy_mood', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(JSON.stringify({ level, at: Date.now() }));
}

/** 'good' (4-5) or 'low' (1-2) if you said so in the last 12 hours, else null. */
export function energyMood(): 'good' | 'low' | null {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'energy_mood'").get() as { value: string } | undefined;
  if (!row) return null;
  try {
    const { level, at } = JSON.parse(row.value) as { level: number; at: number };
    if (Date.now() - at > 12 * 3_600_000) return null;
    return level >= 4 ? 'good' : level <= 2 ? 'low' : null;
  } catch {
    return null;
  }
}

export function bufferMinutesFor(cost: number): number {
  if (cost >= 80) return 180;
  if (cost >= 65) return 120;
  if (cost >= 50) return 90;
  return 60;
}

function fmtDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = minutes / 60;
  return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
}

function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'long' });
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Finds a slot of up to `minutes` starting at `from`, clipped to the next event that
 * starts at/after `from` and to 23:00 that day. Null if less than 30 min would fit. */
function placeSlot(from: Date, minutes: number, others: EventRow[], ignoreEventId?: number): { start: string; end: string } | null {
  const latest = new Date(from);
  latest.setHours(LATEST_HOUR, 0, 0, 0);
  let end = Math.min(from.getTime() + minutes * 60_000, latest.getTime());

  for (const other of others) {
    if (other.id === ignoreEventId) continue;
    const s = new Date(other.start).getTime();
    const e = new Date(other.end).getTime();
    if (s <= from.getTime() && e > from.getTime()) return null; // something is already happening right then
    if (s >= from.getTime() && s < end) end = s;
  }

  if (end - from.getTime() < MIN_BLOCK_MIN * 60_000) return null;
  return { start: from.toISOString(), end: new Date(end).toISOString() };
}

async function pushBlock(blockId: number): Promise<void> {
  const settings = getAutopilotSettings();
  if (!settings.pushToGoogle || !isGoogleConnected()) return;
  const block = db
    .prepare(
      `SELECT rb.*, e.title AS after_title FROM recovery_blocks rb JOIN events e ON e.id = rb.after_event_id WHERE rb.id = ?`
    )
    .get(blockId) as (BlockRow & { after_title: string }) | undefined;
  if (!block || block.status !== 'accepted' || block.google_event_id) return;
  if (new Date(block.end) < new Date()) return;

  try {
    const googleEventId = await pushEventToGoogle({
      title: `Downtime: ${methodLabel(block.method)}`,
      start: block.start,
      end: block.end,
      description: blockDescription(block.reason ?? `Recovery time after "${block.after_title}".`),
      visibility: 'private',
      isRecoveryBlock: true,
    });
    db.prepare('UPDATE recovery_blocks SET google_event_id = ? WHERE id = ?').run(googleEventId, blockId);
  } catch (err) {
    console.warn('[autopilot] push to Google failed:', err instanceof Error ? err.message : err);
  }
}

async function moveBlock(block: BlockRow, start: string, end: string): Promise<void> {
  db.prepare('UPDATE recovery_blocks SET start = ?, end = ? WHERE id = ?').run(start, end, block.id);
  if (block.google_event_id && isGoogleConnected()) {
    try {
      await updateEventTimesOnGoogle(block.google_event_id, start, end);
    } catch (err) {
      console.warn('[autopilot] moving block on Google failed:', err instanceof Error ? err.message : err);
    }
  }
}

async function removeBlock(block: BlockRow): Promise<void> {
  if (block.google_event_id && isGoogleConnected()) {
    try {
      await deleteEventFromGoogle(block.google_event_id);
    } catch (err) {
      console.warn('[autopilot] removing block on Google failed:', err instanceof Error ? err.message : err);
    }
  }
  db.prepare('DELETE FROM recovery_blocks WHERE id = ?').run(block.id);
}

function insertBlock(
  eventId: number,
  slot: { start: string; end: string },
  reason: string,
  kind: BlockRow['kind'],
  origin = 'auto',
  method: string | null = null
): number {
  const result = db
    .prepare(
      `INSERT INTO recovery_blocks (after_event_id, start, end, status, origin, overridden, reason, kind, method)
       VALUES (?, ?, ?, 'accepted', ?, 0, ?, ?, ?)`
    )
    .run(eventId, slot.start, slot.end, origin, reason, kind, method);
  return Number(result.lastInsertRowid);
}

export interface AutopilotResult {
  enabled: boolean;
  created: number;
  updated: number;
  removed: number;
  ranAt: string;
}

let running: Promise<AutopilotResult> | null = null;
let lastResult: AutopilotResult | null = null;

export function getLastAutopilotResult(): AutopilotResult | null {
  return lastResult;
}

/** Safe to call from anywhere, any time (cron, after a sync, after an edit): runs are
 * serialized, and a call during a run just waits for that run. */
export function runAutopilot(): Promise<AutopilotResult> {
  if (running) return running;
  running = runOnce()
    .then((r) => {
      lastResult = r;
      if (r.created || r.updated || r.removed) {
        console.log(`[autopilot] +${r.created} blocks, ~${r.updated} moved, -${r.removed} removed`);
      }
      return r;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** A fresh run (after one that's already going, which may have used older settings). */
export async function runAutopilotFresh(): Promise<AutopilotResult> {
  if (running) await running.catch(() => undefined);
  return runAutopilot();
}

/** Autopilot switched off: the blocks it made by itself that you never touched come off your
 * calendar (and Google). Ones you kept, resized or added yourself stay; switching it back on
 * adds the rest again. */
export async function clearAutoBlocks(): Promise<number> {
  if (running) await running.catch(() => undefined);
  const rows = db
    .prepare("SELECT * FROM recovery_blocks WHERE origin = 'auto' AND overridden = 0 AND status = 'accepted' AND end > ?")
    .all(new Date().toISOString()) as BlockRow[];
  for (const b of rows) await removeBlock(b);
  return rows.length;
}

/** Fire-and-forget variant for request handlers that shouldn't wait on Google calls. */
export function kickAutopilot(): void {
  runAutopilot().catch((err) => console.warn('[autopilot] run failed:', err instanceof Error ? err.message : err));
}

async function runOnce(): Promise<AutopilotResult> {
  const settings = getAutopilotSettings();
  const result: AutopilotResult = { enabled: settings.enabled, created: 0, updated: 0, removed: 0, ranAt: new Date().toISOString() };
  if (!settings.enabled) return result;
  try {
    learnRecoveryMethods(); // which recharge works for you (throttled; feeds the forecast)
  } catch (err) {
    console.warn('[autopilot] learning recharge methods failed:', err instanceof Error ? err.message : err);
  }

  const { events, simEvents, forecast } = computeWeek();
  const now = Date.now();
  const touchedBlockIds = new Set<number>();
  // How you feel right now changes today's and tomorrow's recharge time: feeling good, it's
  // shorter and only bigger plans get it; feeling low, it's longer and more plans get it.
  const mood = energyMood();
  const moodUntil = new Date();
  moodUntil.setDate(moodUntil.getDate() + 2);
  moodUntil.setHours(0, 0, 0, 0);

  // --- 1-4: one buffer after each draining event --------------------------------------
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const cost = simEvents[i].predictedCost;
    if (event.activity_type === 'sleep') continue;
    // Seeing someone you find stressful/demanding/draining always gets recharge time after,
    // even when the plan itself is short (cost >= 10).
    const personReason = cost >= 10 ? bufferReason(getAttendeeIds(event.id)) : null;
    const m = new Date(event.start) < moodUntil ? mood : null;
    const threshold = settings.costThreshold + (m === 'good' ? 15 : m === 'low' ? -10 : 0);
    const wantsBuffer = cost >= threshold || personReason !== null;
    let minutesWanted = personReason ? Math.max(60, bufferMinutesFor(cost)) : bufferMinutesFor(cost);
    if (m === 'good') minutesWanted = Math.max(30, minutesWanted - 30);
    if (m === 'low') minutesWanted += 30;

    const existing = db
      .prepare("SELECT * FROM recovery_blocks WHERE after_event_id = ? AND kind = 'after_event' ORDER BY id DESC LIMIT 1")
      .get(event.id) as BlockRow | undefined;

    if (existing) {
      touchedBlockIds.add(existing.id);
      if (existing.status === 'declined') continue; // you said no: respected forever

      if (existing.overridden || existing.origin !== 'auto') {
        // Yours now: keep your length, just follow the event if it moved.
        if (existing.status === 'accepted' && existing.start !== event.end) {
          const len = new Date(existing.end).getTime() - new Date(existing.start).getTime();
          await moveBlock(existing, event.end, new Date(new Date(event.end).getTime() + len).toISOString());
          result.updated += 1;
        }
        continue;
      }

      if (new Date(existing.start).getTime() <= now) continue; // already underway: leave it

      if (!personReason && cost < threshold - HYSTERESIS) {
        await removeBlock(existing);
        result.removed += 1;
        continue;
      }

      const slot = placeSlot(new Date(event.end), minutesWanted, events, event.id);
      if (!slot) {
        await removeBlock(existing);
        result.removed += 1;
      } else if (slot.start !== existing.start || slot.end !== existing.end) {
        await moveBlock(existing, slot.start, slot.end);
        result.updated += 1;
      }
      continue;
    }

    if (!wantsBuffer) continue;

    const minutes = minutesWanted;
    const slot = placeSlot(new Date(event.end), minutes, events, event.id);
    if (!slot) continue;

    const idea = await rechargeIdea(event.id, slot);
    const reasonBase =
      personReason && cost < threshold
        ? `${personReason.charAt(0).toUpperCase()}${personReason.slice(1)}.`
        : cost >= 100
        ? `"${event.title}" is predicted to drain more than a full battery.`
        : `"${event.title}" is predicted to drain ~${Math.round(cost)}% of your battery.`;
    const reason = reasonBase + idea.text;
    const blockId = insertBlock(event.id, slot, reason, 'after_event', 'auto', idea.method);
    touchedBlockIds.add(blockId);
    await pushBlock(blockId);
    result.created += 1;

    const actualMin = Math.round((new Date(slot.end).getTime() - new Date(slot.start).getTime()) / 60_000);
    notify(
      'autopilot',
      `Protected ${fmtDuration(actualMin)} after "${event.title}"`,
      `${fmtDay(slot.start)} ${fmtTime(slot.start)}–${fmtTime(slot.end)}. ${reason}`,
      { eventId: event.id, dedupeKey: `auto-block-${event.id}` }
    );
  }

  // --- 3: protect an evening on red days -----------------------------------------------
  const protectBlocks = db.prepare("SELECT * FROM recovery_blocks WHERE kind = 'protect_day'").all() as BlockRow[];
  const redDays = new Set(settings.protectRedDays ? forecast.filter((d) => d.overbooked).map((d) => d.date) : []);
  const dayKey = (iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  for (const day of forecast) {
    if (!redDays.has(day.date)) continue;
    const blocksThatDay = (db.prepare('SELECT * FROM recovery_blocks').all() as BlockRow[]).filter((b) => dayKey(b.start) === day.date);
    if (blocksThatDay.some((b) => b.status !== 'declined')) continue; // already has recovery time
    if (blocksThatDay.some((b) => b.kind === 'protect_day')) continue; // you removed it: respected

    const dayEvents = events.filter((e) => dayKey(e.start) === day.date && e.activity_type !== 'sleep');
    const anchor = dayEvents[dayEvents.length - 1];
    if (!anchor) continue;

    // Prefer 19:00 (an evening), or right after the day's last thing if that's later.
    const evening = new Date(anchor.start);
    evening.setHours(19, 0, 0, 0);
    const from = new Date(Math.max(evening.getTime(), new Date(anchor.end).getTime(), now));
    const slot = placeSlot(from, 120, events);
    if (!slot) continue;

    const idea = await rechargeIdea(anchor.id, slot);
    const reason = `${fmtDay(slot.start)} is forecast to end at ${day.endOfDayBattery}% battery, so the evening is protected.${idea.text}`;
    const blockId = insertBlock(anchor.id, slot, reason, 'protect_day', 'auto', idea.method);
    await pushBlock(blockId);
    result.created += 1;
    notify('autopilot', `Protected ${fmtDay(slot.start)} evening`, `${fmtTime(slot.start)}–${fmtTime(slot.end)}. ${reason}`, {
      dedupeKey: `protect-day-${day.date}`,
    });
  }

  // Red days that recovered: drop untouched auto protect-blocks again.
  for (const block of protectBlocks) {
    if (block.origin !== 'auto' || block.overridden || block.status !== 'accepted') continue;
    if (new Date(block.start).getTime() <= now) continue;
    if (!redDays.has(dayKey(block.start))) {
      await removeBlock(block);
      result.removed += 1;
    }
  }

  // Rain: an outdoor recharge idea in the next two days becomes the next indoor one. The time
  // stays protected; only the suggestion (and its title on Google) changes. Not flipped back.
  const outdoor = Object.keys(METHODS).filter((m) => METHODS[m].outdoor);
  const soon = db
    .prepare(
      `SELECT * FROM recovery_blocks WHERE status = 'accepted' AND start > ? AND start < ?
       AND method IN (${outdoor.map(() => '?').join(', ')})`
    )
    .all(new Date().toISOString(), new Date(now + 48 * 3_600_000).toISOString(), ...outdoor) as BlockRow[];
  for (const b of soon) {
    if ((await rainDuring(b.start, b.end)) !== true) continue;
    const next = indoorAlternative(b.method!);
    const from = methodLabel(b.method);
    const to = methodLabel(next);
    const reason = `${(b.reason ?? '').replace(/\s*Recharge idea: .*$/s, '')} Recharge idea: ${to} (rain expected, so not ${from}).`.trim();
    db.prepare("UPDATE recovery_blocks SET method = ?, weather_note = 'rain', reason = ? WHERE id = ?").run(next, reason, b.id);
    if (b.google_event_id && isGoogleConnected()) {
      try {
        await updateEventTextOnGoogle(b.google_event_id, `Downtime: ${to}`, blockDescription(reason));
      } catch (err) {
        console.warn('[autopilot] renaming block on Google failed:', err instanceof Error ? err.message : err);
      }
    }
    notify('autopilot', `Rain expected: ${to} instead of ${from}`, `${fmtDay(b.start)} ${fmtTime(b.start)}–${fmtTime(b.end)}. Your recharge time stays; only the idea changed.`, {
      eventId: b.after_event_id,
      dedupeKey: `rain-${b.id}`,
    });
    result.updated += 1;
  }

  // Retry pushes that failed earlier (e.g. Google connected after the block was made).
  const unpushed = db
    .prepare("SELECT id FROM recovery_blocks WHERE status = 'accepted' AND google_event_id IS NULL AND end > ?")
    .all(new Date().toISOString()) as { id: number }[];
  for (const { id } of unpushed) await pushBlock(id);

  return result;
}

// ---- Manual overrides (UI buttons and voice commands) --------------------------------

export async function declineBlock(blockId: number): Promise<boolean> {
  const block = db.prepare('SELECT * FROM recovery_blocks WHERE id = ?').get(blockId) as BlockRow | undefined;
  if (!block) return false;
  if (block.google_event_id && isGoogleConnected()) {
    try {
      await deleteEventFromGoogle(block.google_event_id);
    } catch (err) {
      console.warn('[autopilot] removing block on Google failed:', err instanceof Error ? err.message : err);
    }
  }
  // Keep the row as 'declined' so the autopilot remembers you said no.
  db.prepare("UPDATE recovery_blocks SET status = 'declined', overridden = 1, google_event_id = NULL WHERE id = ?").run(blockId);
  return true;
}

export async function acceptBlock(blockId: number): Promise<boolean> {
  const block = db.prepare('SELECT * FROM recovery_blocks WHERE id = ?').get(blockId) as BlockRow | undefined;
  if (!block) return false;
  db.prepare("UPDATE recovery_blocks SET status = 'accepted', overridden = 1 WHERE id = ?").run(blockId);
  await pushBlock(blockId);
  return true;
}

export async function resizeBlock(blockId: number, minutes: number): Promise<BlockRow | null> {
  const block = db.prepare('SELECT * FROM recovery_blocks WHERE id = ?').get(blockId) as BlockRow | undefined;
  if (!block) return null;
  const clamped = Math.max(MIN_BLOCK_MIN, Math.min(6 * 60, Math.round(minutes)));
  const end = new Date(new Date(block.start).getTime() + clamped * 60_000).toISOString();
  db.prepare('UPDATE recovery_blocks SET overridden = 1 WHERE id = ?').run(blockId);
  await moveBlock(block, block.start, end);
  return db.prepare('SELECT * FROM recovery_blocks WHERE id = ?').get(blockId) as BlockRow;
}

/** "Block 2 hours after X": creates (or resizes) the buffer after an event on request.
 * Counts as your choice, so the autopilot won't shrink or remove it. */
export async function requestBlockAfter(eventId: number, minutes: number): Promise<BlockRow | null> {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as EventRow | undefined;
  if (!event) return null;
  const existing = db
    .prepare("SELECT * FROM recovery_blocks WHERE after_event_id = ? AND kind = 'after_event' ORDER BY id DESC LIMIT 1")
    .get(eventId) as BlockRow | undefined;

  if (existing) {
    if (existing.status === 'declined') {
      db.prepare("UPDATE recovery_blocks SET status = 'accepted' WHERE id = ?").run(existing.id);
    }
    const resized = await resizeBlock(existing.id, minutes);
    if (resized && !resized.google_event_id) await pushBlock(resized.id);
    return resized;
  }

  const start = new Date(event.end);
  const end = new Date(start.getTime() + Math.max(MIN_BLOCK_MIN, minutes) * 60_000);
  const id = insertBlock(eventId, { start: start.toISOString(), end: end.toISOString() }, `You asked for recovery time after "${event.title}".`, 'after_event', 'voice');
  db.prepare('UPDATE recovery_blocks SET overridden = 1 WHERE id = ?').run(id);
  await pushBlock(id);
  return db.prepare('SELECT * FROM recovery_blocks WHERE id = ?').get(id) as BlockRow;
}
