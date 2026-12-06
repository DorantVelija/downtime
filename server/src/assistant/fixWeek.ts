// "Fix my week": finds the smallest set of changes that gets overbooked (red) days back
// above 40%, by actually re-simulating the week for every option, so the impact numbers
// include the knock-on effect on the following days (battery carries over).
//
// Rules (the "criteria"):
//   - Mandatory events and routines are never touched.
//   - Options, from least to most disruptive: shorten (long plans), move to another day,
//     cancel. Cancel only wins if nothing gentler fixes it.
//   - Every proposal asks for your yes first (showing the exact message the people on the
//     plan will get), then the app makes the change and sends it (see tellPeople.ts). Only
//     Google meetings with invitees the app doesn't know stay advice: it can't tell them.
//   - Safe changes (your own plans, nobody else on them, nothing mandatory) happen by
//     themselves with "Fix overbooked days for me" on; you're told, with an Undo.
//   - A cancelled plan is *parked*, not lost, so it can come back on a day you have more
//     energy. Moves never land on top of another plan.
import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { simulateWeek, type DayForecast, type SimEvent } from '../scoring/batterySim.js';
import { computeWeek, getRecoveryRate } from '../scoring/forecast.js';
import { getPreferences } from '../routes/preferences.js';
import { dateKey } from '../routines/materialize.js';
import { isMovable, moveEvent, dayWord } from './planner.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { deleteEventFromGoogle, deleteBlocksOnGoogleForEvent, updateEventTimesOnGoogle } from '../calendar/sync.js';
import { runAutopilot } from '../autopilot/recovery.js';
import { createEventRecord } from '../events/create.js';
import { notify } from '../notifications.js';
import { getAutopilotSettings } from '../autopilot/settings.js';
import { findOverlap, nextFreeSlot, hm } from '../events/overlap.js';
import { peopleOf, peopleByIds, tellPeople, shortName, changeMessage } from './tellPeople.js';
import { joinAnd } from './invites.js';

const RED = 40;

export type FixAction = 'shorten' | 'move' | 'cancel';

export interface FixProposal {
  eventId: number;
  title: string;
  action: FixAction;
  fromDate: string;
  toDate?: string;
  newStart?: string;
  newEnd?: string;
  /** False only for meetings with invitees the app can't reach: shown as advice. */
  canApply: boolean;
  /** First names of the people on the plan, who get a message when it's applied. */
  people: string[];
  /** What each of them will get, shown before you confirm. */
  messages: { name: string; text: string }[];
  impact: { date: string; before: number; after: number }[];
  summary: string;
}

export interface FixPlan {
  before: DayForecast[];
  after: DayForecast[];
  redBefore: string[];
  redAfter: string[];
  proposals: FixProposal[];
  message: string;
}

const OBLIGATION_TYPES = new Set(['uni', 'work', 'commute', 'meeting', 'class', 'study', 'errands', 'chores', 'sleep']);
const OBLIGATION_RE = /\b(lecture|class|seminar|exam|lab|tutorial|shift|work|meeting|appointment|doctor|dentist|therapy|interview|deadline)\b/i;

const ACTION_PENALTY: Record<FixAction, number> = { shorten: 0, move: 1, cancel: 2.5 };

function score(f: DayForecast[]): [number, number] {
  const red = f.filter((d) => d.endOfDayBattery < RED).length;
  const shortfall = f.reduce((s, d) => s + Math.max(0, RED - d.endOfDayBattery), 0);
  return [red, shortfall];
}

function fmtHours(min: number): string {
  return min % 60 === 0 ? `${min / 60}h` : `${(min / 60).toFixed(1)}h`;
}

export function planFixes(opts: { onlyDates?: string[]; maxChanges?: number; exclude?: number[]; noCancel?: boolean } = {}): FixPlan {
  const { batteryNow, forecast, events, simEvents, signals, blockBonus } = computeWeek();
  const now = new Date();
  const rate = getRecoveryRate();
  const prefs = getPreferences();
  const sim = (list: SimEvent[]) => simulateWeek(batteryNow, list, rate, now, 7, prefs, signals.dayAdjust, blockBonus);

  const today = dateKey(now);
  const redBefore = forecast.filter((d) => d.overbooked).map((d) => d.date);
  const focus = new Set(opts.onlyDates ?? redBefore);

  // Working copy: index-aligned with `events`.
  const working: (SimEvent | null)[] = simEvents.map((s) => ({ ...s }));
  let current = forecast;
  const used = new Set<number>();
  const proposals: FixProposal[] = [];
  // Presentation demo loaded (Settings): plans with your real chat contacts are left alone,
  // so nothing tapped during a demo can text a real person. Demo plans are fair game.
  const demoGuard = db.prepare("SELECT 1 FROM app_settings WHERE key = 'demo_state'").get()
    ? new Set(
        (db
          .prepare(
            `SELECT DISTINCT ep.event_id AS id FROM event_people ep
             JOIN events e ON e.id = ep.event_id JOIN people p ON p.id = ep.person_id
             WHERE e.demo = 0 AND (EXISTS (SELECT 1 FROM person_identities i WHERE i.person_id = p.id AND i.source = 'whatsapp')
                OR EXISTS (SELECT 1 FROM message_stats m WHERE m.person_id = p.id AND m.msgs_in + m.msgs_out > 0))`
          )
          .all() as { id: number }[]).map((r) => r.id)
      )
    : null;

  for (let round = 0; round < (opts.maxChanges ?? 4); round++) {
    const stillRed = current.filter((d) => d.endOfDayBattery < RED && focus.has(d.date));
    if (stillRed.length === 0) break;
    const redDates = new Set(stillRed.map((d) => d.date));

    let best: { proposal: FixProposal; next: (SimEvent | null)[]; forecast: DayForecast[]; key: number[] } | null = null;
    const [curRed, curShort] = score(current);

    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      const ws = working[i];
      if (!ws || used.has(e.id) || opts.exclude?.includes(e.id) || demoGuard?.has(e.id)) continue;
      // Automatic mode only touches your own social / free-time plans: never work, uni or
      // anything that looks like a class, exam or shift (those you'd want to decide).
      // It also never changes a plan someone else is on: that needs you (and a message to them).
      const attendees = getAttendeeIds(e.id);
      if (opts.noCancel && (!isMovable(e) || attendees.length > 0 || e.is_work || OBLIGATION_TYPES.has(e.activity_type) || OBLIGATION_RE.test(e.title))) continue;
      const from = dateKey(new Date(e.start));
      if (!redDates.has(from) || e.mandatory || e.source === 'routine' || ws.predictedCost < 10) continue;
      if (new Date(e.start) <= now) continue; // already started

      const reach = attendees.length ? peopleOf(e.id) : [];
      const people = reach.map((p) => shortName(p.name));
      const canApply = isMovable(e) || people.length > 0;
      const durMs = new Date(e.end).getTime() - new Date(e.start).getTime();
      const options: { action: FixAction; replacement: SimEvent | null; toDate?: string; newStart?: string; newEnd?: string }[] = [];

      if (!opts.noCancel) options.push({ action: 'cancel', replacement: null });

      if (durMs >= 90 * 60_000) {
        const newEnd = new Date(new Date(e.start).getTime() + Math.round(durMs / 2 / 900_000) * 900_000).toISOString();
        const cost = predictEventCost({ ...e, end: newEnd }, attendees).predictedCost;
        options.push({ action: 'shorten', replacement: { ...ws, end: newEnd, predictedCost: cost }, newEnd });
      }

      for (const day of current) {
        if (day.date === from || day.date === today) continue;
        const start = new Date(`${day.date}T00:00:00`);
        const old = new Date(e.start);
        start.setHours(old.getHours(), old.getMinutes(), 0, 0);
        if (start <= now) continue;
        let newStart = start.toISOString();
        let newEnd = new Date(start.getTime() + durMs).toISOString();
        if (findOverlap(newStart, newEnd, e.id)) {
          // Same time is taken that day: the nearest free time instead, or skip the day.
          const slot = nextFreeSlot(newStart, newEnd, e.id);
          if (!slot || Math.abs(new Date(slot.start).getTime() - start.getTime()) > 4 * 3_600_000) continue;
          newStart = slot.start;
          newEnd = slot.end;
        }
        const cost = predictEventCost({ ...e, start: newStart, end: newEnd }, attendees).predictedCost;
        options.push({ action: 'move', replacement: { ...ws, start: newStart, end: newEnd, predictedCost: cost }, toDate: day.date, newStart, newEnd });
      }

      for (const opt of options) {
        const next = [...working];
        next[i] = opt.replacement;
        const f = sim(next.filter((x): x is SimEvent => x !== null));
        const [red, shortfall] = score(f);
        if (red > curRed || (red === curRed && shortfall >= curShort - 1)) continue; // must clearly help
        if (opt.toDate && f.find((d) => d.date === opt.toDate)!.endOfDayBattery < RED) continue; // don't just move the problem
        // Changing a plan with people costs a little more (they're affected), so a solo plan
        // that fixes the day as well is preferred.
        const key = [red, Math.round(shortfall / 5) + ACTION_PENALTY[opt.action] + (canApply ? 0 : 1.5) + (people.length ? 0.5 : 0)];

        if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && key[1] < best.key[1])) {
          const impact = f
            .map((d, k) => ({ date: d.date, before: current[k].endOfDayBattery, after: d.endOfDayBattery }))
            .filter((x) => Math.abs(x.after - x.before) >= 1);
          const fromImp = impact.find((x) => x.date === from);
          const toImp = opt.toDate ? impact.find((x) => x.date === opt.toDate) : undefined;
          const delta = (x: { before: number; after: number } | undefined, date: string) =>
            x ? `${x.before}% → ${x.after}%` : `stays at ${f.find((d) => d.date === date)?.endOfDayBattery ?? '?'}%`;
          const sameTime = opt.newStart && new Date(opt.newStart).getHours() === new Date(e.start).getHours() && new Date(opt.newStart).getMinutes() === new Date(e.start).getMinutes();
          const at = opt.newStart && !sameTime ? ` at ${hm(opt.newStart)}` : '';
          const summary =
            opt.action === 'move'
              ? `Move ${e.title} from ${dayWord(from)} to ${dayWord(opt.toDate!)}${at}: ${dayWord(from)} ${delta(fromImp, from)}, ${dayWord(opt.toDate!)} ${delta(toImp, opt.toDate!)}.`
              : opt.action === 'shorten'
                ? `Shorten ${e.title} to ${fmtHours(Math.round((new Date(opt.newEnd!).getTime() - new Date(e.start).getTime()) / 60_000))}: ${dayWord(from)} ${delta(fromImp, from)}.`
                : `Cancel ${e.title} (${dayWord(from)}): ${dayWord(from)} ${delta(fromImp, from)}. It gets parked so you can bring it back later.`;
          best = {
            key,
            next,
            forecast: f,
            proposal: {
              eventId: e.id,
              title: e.title,
              action: opt.action,
              fromDate: from,
              toDate: opt.toDate,
              newStart: opt.newStart,
              newEnd: opt.newEnd,
              canApply,
              people,
              messages: reach.map((p) => ({
                name: shortName(p.name),
                text: changeMessage(
                  e,
                  opt.action === 'move' ? { kind: 'move', newStart: opt.newStart! } : opt.action === 'shorten' ? { kind: 'shorten', newEnd: opt.newEnd! } : { kind: 'cancel' },
                  p.name
                ),
              })),
              impact,
              summary: canApply ? summary : `${summary} (It has invitees I can't message: change it with them.)`,
            },
          };
        }
      }
    }

    if (!best) break;
    const chosen: NonNullable<typeof best> = best;
    proposals.push(chosen.proposal);
    used.add(chosen.proposal.eventId);
    working.splice(0, working.length, ...chosen.next);
    current = chosen.forecast;
  }

  const redAfter = current.filter((d) => d.endOfDayBattery < RED).map((d) => d.date);
  const message =
    redBefore.length === 0 && !opts.onlyDates
      ? 'No day is in the red. Nothing to fix.'
      : proposals.length === 0
        ? 'Nothing optional can be changed to help: the heavy days are mandatory or routines. Protect your evenings and sleep.'
        : redAfter.length === 0
          ? `${proposals.length} change${proposals.length === 1 ? '' : 's'} would get every day out of the red.`
          : `${proposals.length} change${proposals.length === 1 ? '' : 's'} would help; ${redAfter.map(dayWord).join(', ')} would still be low because of mandatory plans.`;

  return { before: forecast, after: current, redBefore, redAfter, proposals, message };
}

// ---- applying (one tap from you, or automatic for safe changes) ----------------------------

/** Cancels a plan without losing it: saved to parked_plans, removed from the calendar
 * (and Google, with its recharge buffers). */
export async function parkEvent(event: EventRow, reason: string): Promise<number> {
  const personIds = getAttendeeIds(event.id);
  const result = db
    .prepare(
      `INSERT INTO parked_plans (title, activity_type, original_start, duration_min, group_size, is_work, person_ids, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.title,
      event.activity_type,
      event.start,
      Math.round((new Date(event.end).getTime() - new Date(event.start).getTime()) / 60_000),
      event.group_size,
      event.is_work,
      JSON.stringify(personIds),
      reason
    );

  const row = db.prepare('SELECT calendar_id, routine_id FROM events WHERE id = ?').get(event.id) as { calendar_id: string | null; routine_id: number | null };
  if (isGoogleConnected()) {
    await deleteBlocksOnGoogleForEvent(event.id);
    if (row?.calendar_id && !row.routine_id) await deleteEventFromGoogle(row.calendar_id).catch(() => undefined);
  }
  db.prepare('DELETE FROM events WHERE id = ?').run(event.id);
  return Number(result.lastInsertRowid);
}

/** Makes one change. People on the plan get a message about it (or one waits in your
 * notifications); `told` says which, for the reply. */
export async function applyFix(p: { eventId: number; action: FixAction; newStart?: string; newEnd?: string }): Promise<{ ok: boolean; message: string; told?: string }> {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(p.eventId) as EventRow | undefined;
  if (!event) return { ok: false, message: 'That plan no longer exists.' };
  if (event.mandatory || event.source === 'routine') return { ok: false, message: `${event.title} is mandatory, so I won't change it.` };
  const people = peopleOf(event.id);
  if (!isMovable(event) && people.length === 0) return { ok: false, message: `${event.title} has invitees I can't message: change it with them, and I'll pick up the change.` };

  if (p.action === 'move' && p.newStart) {
    let target = new Date(p.newStart);
    const len = new Date(event.end).getTime() - new Date(event.start).getTime();
    // Something was added there since the proposal: take the nearest free time instead.
    if (findOverlap(target.toISOString(), new Date(target.getTime() + len).toISOString(), event.id)) {
      const slot = nextFreeSlot(target.toISOString(), new Date(target.getTime() + len).toISOString(), event.id);
      if (!slot) return { ok: false, message: `${dayWord(dateKey(target))} filled up, so I didn't move ${event.title}. Re-check the week.` };
      target = new Date(slot.start);
    }
    const r = await moveEvent(event, target);
    const told = tellPeople(event, people, { kind: 'move', newStart: r.start });
    const at = hm(r.start);
    return { ok: true, told, message: `Moved ${event.title} to ${dayWord(dateKey(new Date(r.start)))} at ${at}.${r.googleError ? ` (Google: ${r.googleError})` : ''}${told}` };
  }
  if (p.action === 'shorten' && p.newEnd) {
    db.prepare('UPDATE events SET end = ? WHERE id = ?').run(p.newEnd, event.id);
    const row = db.prepare('SELECT calendar_id FROM events WHERE id = ?').get(event.id) as { calendar_id: string | null };
    if (row.calendar_id && isGoogleConnected()) await updateEventTimesOnGoogle(row.calendar_id, event.start, p.newEnd).catch(() => undefined);
    await runAutopilot();
    const told = tellPeople(event, people, { kind: 'shorten', newEnd: p.newEnd });
    return { ok: true, told, message: `Shortened ${event.title}.${told}` };
  }
  if (p.action === 'cancel') {
    await parkEvent(event, 'Cancelled to protect your energy');
    await runAutopilot();
    const told = tellPeople(event, people, { kind: 'cancel' });
    return { ok: true, told, message: `Cancelled ${event.title}. It's parked, so you can bring it back later.${told}` };
  }
  return { ok: false, message: 'Unknown change.' };
}

// ---- parked plans ---------------------------------------------------------------------

export interface ParkedPlan {
  id: number;
  title: string;
  activity_type: string;
  original_start: string;
  duration_min: number;
  group_size: number;
  is_work: number;
  person_ids: string;
  reason: string | null;
  parked_at: string;
}

export function listParked(): ParkedPlan[] {
  return db.prepare('SELECT * FROM parked_plans ORDER BY id DESC').all() as ParkedPlan[];
}

/** Best upcoming day to bring a parked plan back: same time of day, the day that stays
 * highest after adding it, and only if it stays >= 50%. */
export function bestRestoreDay(p: ParkedPlan, withinDays = 6): { date: string; start: string; after: number } | null {
  const { forecast } = computeWeek();
  const personIds = JSON.parse(p.person_ids) as number[];
  const orig = new Date(p.original_start);
  let best: { date: string; start: string; after: number } | null = null;
  for (const day of forecast.slice(0, withinDays + 1)) {
    const start = new Date(`${day.date}T00:00:00`);
    start.setHours(orig.getHours(), orig.getMinutes(), 0, 0);
    if (start.getTime() < Date.now() + 60 * 60_000) continue; // at least an hour from now
    const row: EventRow = {
      id: -1,
      title: p.title,
      start: start.toISOString(),
      end: new Date(start.getTime() + p.duration_min * 60_000).toISOString(),
      activity_type: p.activity_type,
      group_size: p.group_size,
      is_work: p.is_work,
      source: 'manual',
      mandatory: 0,
    };
    const after = Math.round(day.endOfDayBattery - predictEventCost(row, personIds).predictedCost);
    if (after >= 50 && (!best || after > best.after)) best = { date: day.date, start: row.start, after };
  }
  return best;
}

/** Where a parked plan would go back: that day (or the best one) at its old time, moved to the
 * nearest free time if something is there now. */
function restoreSlot(p: ParkedPlan, date?: string): { start: string; end: string } | { error: string } {
  let start: string;
  if (date) {
    const s = new Date(`${date}T00:00:00`);
    const orig = new Date(p.original_start);
    s.setHours(orig.getHours(), orig.getMinutes(), 0, 0);
    start = s.toISOString();
  } else {
    const best = bestRestoreDay(p);
    if (!best) return { error: `No day this week has room for ${p.title} without draining you. I'll keep it parked.` };
    start = best.start;
  }
  let end = new Date(new Date(start).getTime() + p.duration_min * 60_000).toISOString();
  if (findOverlap(start, end)) {
    const slot = nextFreeSlot(start, end);
    if (!slot) return { error: `${dayWord(dateKey(new Date(start)))} is full at that time, so ${p.title} stays parked.` };
    ({ start, end } = slot);
  }
  return { start, end };
}

export interface RestorePreview {
  date: string;
  start: string;
  end: string;
  /** How that day would end with it (only when the app picked the day). */
  after: number | null;
  /** What each person on it would get, if you bring it back and tell them. */
  messages: { name: string; text: string }[];
}

/** The way back for a parked plan (the best day, or the one given), with the messages ready. */
export function restorePreview(p: ParkedPlan, date?: string): RestorePreview | null {
  const best = date ? null : bestRestoreDay(p);
  if (!date && !best) return null;
  const slot = restoreSlot(p, date ?? best!.date);
  if ('error' in slot) return null;
  const people = peopleByIds(JSON.parse(p.person_ids) as number[]);
  return {
    date: dateKey(new Date(slot.start)),
    start: slot.start,
    end: slot.end,
    after: best?.after ?? null,
    messages: people.map((x) => ({
      name: shortName(x.name),
      text: changeMessage({ title: p.title, start: slot.start, activity_type: p.activity_type }, { kind: 'restore', newStart: slot.start }, x.name),
    })),
  };
}

/** Puts a parked plan back. With `tell`, the people on it get the new time on WhatsApp
 * (you chose "Bring back & tell"); without it, nobody is messaged. */
export async function restoreParked(
  id: number,
  date?: string,
  opts: { tell?: boolean } = {}
): Promise<{ ok: boolean; message: string; eventId?: number; told?: string }> {
  const p = db.prepare('SELECT * FROM parked_plans WHERE id = ?').get(id) as ParkedPlan | undefined;
  if (!p) return { ok: false, message: 'That parked plan is gone.' };
  const slot = restoreSlot(p, date);
  if ('error' in slot) return { ok: false, message: slot.error };
  const { start, end } = slot;
  const { row } = await createEventRecord({
    title: p.title,
    start,
    end,
    activity_type: p.activity_type,
    group_size: p.group_size,
    is_work: Boolean(p.is_work),
    person_ids: JSON.parse(p.person_ids) as number[],
  });
  db.prepare('DELETE FROM parked_plans WHERE id = ?').run(id);
  await runAutopilot();
  const at = hm(start);
  const people = peopleOf(row.id);
  const told = opts.tell && people.length ? tellPeople(row, people, { kind: 'restore', newStart: start }) : '';
  const quiet = !opts.tell && people.length ? ` I didn't message ${joinAnd(people.map((x) => shortName(x.name)))}.` : '';
  return { ok: true, message: `${p.title} is back on ${dayWord(dateKey(new Date(start)))} at ${at}.${told}${quiet}`, eventId: row.id, told };
}

// ---- automatic fixing ---------------------------------------------------------------------
// With "Fix overbooked days for me" on, the app moves or shortens plans that are only yours
// (nobody else on them, not mandatory, not work or uni) by itself and tells you, with an
// Undo. Cancelling, and anything with people, is one tap from you. An undone change is not
// retried.

function skipList(): number[] {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'autofix_skip'").get() as { value: string } | undefined;
  try {
    return row ? (JSON.parse(row.value) as number[]) : [];
  } catch {
    return [];
  }
}

function addToSkip(eventId: number): void {
  const list = [...new Set([...skipList(), eventId])].slice(-200);
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('autofix_skip', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(list));
}

let autoFixRunning = false;

export interface AutoFixed {
  message: string;
  eventId: number;
  /** Where it was, for Undo. */
  start: string;
  end: string;
}

/** Applies the safe fixes (move / shorten your own plans) and tells you. Returns what it did. */
export async function autoFixWeek(opts: { onlyDates?: string[] } = {}): Promise<AutoFixed[]> {
  const settings = getAutopilotSettings();
  if (!settings.enabled || !settings.autoFix || autoFixRunning) return [];
  autoFixRunning = true;
  try {
    // Leave alone what you undid, and anything added in the last hour (you just chose it).
    const recent = (db.prepare("SELECT id FROM events WHERE created_at >= datetime('now', '-60 minutes')").all() as { id: number }[]).map((r) => r.id);
    const plan = planFixes({ onlyDates: opts.onlyDates, maxChanges: 3, exclude: [...skipList(), ...recent], noCancel: true });
    const done: AutoFixed[] = [];
    for (const p of plan.proposals) {
      if (!p.canApply || p.action === 'cancel' || p.people.length) continue;
      const before = db.prepare('SELECT start, end, title FROM events WHERE id = ?').get(p.eventId) as { start: string; end: string; title: string } | undefined;
      if (!before) continue;
      const r = await applyFix(p);
      if (!r.ok) continue;
      const gain = p.impact.find((i) => i.date === p.fromDate);
      const body = gain ? `${dayWord(p.fromDate)} now ends around ${gain.after}% instead of ${gain.before}%.` : r.message;
      notify('autopilot', r.message.replace(/\.$/, '') + ' to protect your energy', body, {
        eventId: p.eventId,
        dedupeKey: `autofix-${p.eventId}-${p.action}-${p.newStart ?? p.newEnd ?? ''}`,
        action: { type: 'undo', eventId: p.eventId, start: before.start, end: before.end },
      });
      done.push({ message: r.message, eventId: p.eventId, start: before.start, end: before.end });
    }
    return done;
  } finally {
    autoFixRunning = false;
  }
}

/** Puts a plan back where it was before an automatic change, and never auto-changes it again. */
export async function undoFix(eventId: number, start: string, end: string): Promise<{ ok: boolean; message: string }> {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as (EventRow & { calendar_id: string | null }) | undefined;
  if (!event) return { ok: false, message: 'That plan no longer exists.' };
  addToSkip(eventId);
  db.prepare('UPDATE events SET start = ?, end = ? WHERE id = ?').run(start, end, eventId);
  if (event.calendar_id && isGoogleConnected()) await updateEventTimesOnGoogle(event.calendar_id, start, end).catch(() => undefined);
  await runAutopilot();
  return { ok: true, message: `${event.title} is back where it was. I won't change it automatically again.` };
}
