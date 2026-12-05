// Voice/text command engine: one sentence in, an action + a short spoken reply out.
// Used by both voice front-ends (browser speech recognition, and the ElevenLabs assistant
// agent via its `app_command` client tool), and by plain typed text.
//
// Rule-based on purpose: works offline with zero keys and is predictable on stage.
// Destructive actions (deleting a real event) ask for a spoken "yes" first.
import { db } from '../db/client.js';
import { explainDay } from './planner.js';
import { planFixes, applyFix, listParked, restoreParked } from './fixWeek.js';
import { reactToEnergy } from './energyReactions.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { computeWeek } from '../scoring/forecast.js';
import { extractNewEventFromTranscript, extractFromVoiceTranscript, detectActivityType, detectPeopleMentioned } from '../llm/labeler.js';
import { closestNameMatch } from '../util/fuzzyMatch.js';
import { normalizeSpoken, parseDay, parseDurationMinutes } from '../util/timeParse.js';
import { createEventRecord, resolveOrCreatePeople } from '../events/create.js';
import { applyRating } from '../routes/ratings.js';
import { runAutopilot, declineBlock, requestBlockAfter, type BlockRow } from '../autopilot/recovery.js';
import { getAutopilotSettings, saveAutopilotSettings } from '../autopilot/settings.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { deleteEventFromGoogle, deleteBlocksOnGoogleForEvent } from '../calendar/sync.js';
import { recordEnergy } from '../wellbeing.js';
import { findRebalance, moveEvent, isMovable, buildBriefing, dayWord } from './planner.js';
import { parseTimespan } from '../util/timeParse.js';
import { skipOccurrence, dateKey } from '../routines/materialize.js';
import { bufferReason, traitsOf, TRAITS } from '../people/traits.js';
import { bufferMinutesFor } from '../autopilot/recovery.js';

export interface CommandResult {
  intent: string;
  reply: string;
  /** True when something in the calendar/data changed, so the UI should refresh. */
  changed: boolean;
  /** True when the assistant is waiting for "yes"/"no". */
  awaitingConfirmation?: boolean;
}

let pending: { describe: string; run: () => Promise<CommandResult>; expires: number } | null = null;

const STOPWORDS = new Set([
  'the', 'and', 'with', 'for', 'my', 'our', 'your', 'from', 'after', 'before', 'this', 'that', 'next', 'today', 'tomorrow',
  'tonight', 'cancel', 'delete', 'remove', 'block', 'buffer', 'add', 'please', 'event', 'meeting', 'at', 'on', 'in', 'of',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'hours', 'hour', 'minutes', 'was', 'it',
  'how', 'what', 'should', 'can', 'go', 'to', 'log', 'rate', 'recharge', 'recovery', 'time', 'me', 'i', 'a', 'an',
]);

function pct(n: number): string {
  return `${Math.round(n)}%`;
}

/** Predicted costs can exceed 100 (the model is additive); say that in words. */
function drainWords(cost: number): string {
  return cost >= 100 ? 'more than a full battery' : `about ${pct(cost)}`;
}

/** "Predicted drain: about 30%" or, for recharging things, "it should recharge you about 8%". */
function effectWords(cost: number): string {
  return cost < 0 ? `it should recharge you about ${pct(-cost)}` : `predicted drain ${drainWords(cost)}`;
}

function dayName(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return 'today';
  if (d.toDateString() === tomorrow.toDateString()) return 'tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function durationWords(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const h = Math.round((minutes / 60) * 10) / 10;
  return h === 1 ? '1 hour' : `${h} hours`;
}

function attendeeNames(eventId: number): string[] {
  return (db
    .prepare('SELECT p.display_name FROM event_people ep JOIN people p ON p.id = ep.person_id WHERE ep.event_id = ?')
    .all(eventId) as { display_name: string }[]).map((r) => r.display_name.toLowerCase());
}

/** Picks the event a sentence is about: title words and attendee names that appear in
 * it, optionally restricted to a mentioned day. Ties go to the soonest one. */
function findEvent(text: string, candidates: EventRow[], allowDayOnly = true, minScore = 1): EventRow | null {
  const t = normalizeSpoken(text);
  const day = parseDay(t, new Date());
  const pool = day ? candidates.filter((e) => new Date(e.start).toDateString() === day.toDateString()) : candidates;
  if (pool.length === 0) return null;

  let best: { event: EventRow; score: number } | null = null;
  for (const event of pool) {
    let score = 0;
    for (const word of event.title.toLowerCase().split(/[^a-zà-ſ0-9]+/)) {
      if (word.length >= 3 && !STOPWORDS.has(word) && new RegExp(`\\b${word}`).test(t)) score += 2;
    }
    for (const name of attendeeNames(event.id)) {
      const first = name.split(/\s+/)[0];
      if (first.length >= 3 && t.includes(first)) score += 2;
    }
    if (event.activity_type && new RegExp(`\\b${event.activity_type}\\b`).test(t)) score += 1;
    if (score >= minScore && (!best || score > best.score)) best = { event, score };
  }
  if (best) return best.event;
  // A day was named but nothing else matched: if there's exactly one thing that day, it's that.
  if (allowDayOnly && day && pool.length === 1) return pool[0];
  return null;
}

function upcomingEvents(days = 14): EventRow[] {
  return db
    .prepare("SELECT * FROM events WHERE end >= ? AND start <= ? AND source != 'routine' ORDER BY start ASC")
    .all(new Date().toISOString(), new Date(Date.now() + days * 86_400_000).toISOString()) as EventRow[];
}

function recentUnrated(hours = 72): EventRow[] {
  return db
    .prepare(
      `SELECT e.* FROM events e LEFT JOIN ratings r ON r.event_id = e.id
       WHERE r.event_id IS NULL AND e.end <= ? AND e.end >= ? AND e.source != 'routine'
       ORDER BY e.end DESC`
    )
    .all(new Date().toISOString(), new Date(Date.now() - hours * 3_600_000).toISOString()) as EventRow[];
}

function blockFor(eventId: number): BlockRow | undefined {
  return db
    .prepare("SELECT * FROM recovery_blocks WHERE after_event_id = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1")
    .get(eventId) as BlockRow | undefined;
}

// ---- intents ---------------------------------------------------------------------------

function helpReply(): CommandResult {
  return {
    intent: 'help',
    changed: false,
    reply:
      'You can say things like: "Brief me", "I\'m exhausted", "How\'s my battery?", "What does my week look like?", "Add dinner with Ana Friday at 7", "Move dinner to Saturday", "Fix my week", ' +
      '"Should I go to the party on Saturday?", "Block 2 hours after the offsite", "Remove the buffer on Thursday", ' +
      '"Cancel lunch tomorrow", "The dinner was fun but draining", or "Turn off autopilot".',
  };
}

function statusReply(): CommandResult {
  const { batteryNow, forecast, mood, signals } = computeWeek();
  const today = forecast[0];
  const willing = today ? ` Willingness for extra plans today is ${today.willingness.label.toLowerCase()}.` : '';
  const why = signals.reasons.length ? ` That includes: ${signals.reasons.join('; ')}.` : '';
  return {
    intent: 'status',
    changed: false,
    reply: `Your battery is at ${pct(batteryNow)}.${why} The week looks ${mood.mood.toLowerCase()}: ${mood.reason}.${willing}`,
  };
}

function weekReply(): CommandResult {
  const { forecast } = computeWeek();
  const red = forecast.filter((d) => d.overbooked);
  const lowest = [...forecast].sort((a, b) => a.endOfDayBattery - b.endOfDayBattery)[0];
  const best = [...forecast].sort((a, b) => b.endOfDayBattery - a.endOfDayBattery)[0];
  const name = (date: string) => dayName(`${date}T12:00:00`);
  const protectedCount = (db
    .prepare("SELECT COUNT(*) AS n FROM recovery_blocks WHERE status = 'accepted' AND end > ?")
    .get(new Date().toISOString()) as { n: number }).n;

  const redText = red.length
    ? `${red.length} day${red.length === 1 ? '' : 's'} in the red: ${red.map((d) => name(d.date)).join(', ')}.`
    : 'No days in the red.';
  return {
    intent: 'week',
    changed: false,
    reply: `${redText} Lowest is ${name(lowest.date)} at ${pct(lowest.endOfDayBattery)}; best is ${name(best.date)} at ${pct(
      best.endOfDayBattery
    )}. I'm protecting ${protectedCount} recharge block${protectedCount === 1 ? '' : 's'} for you.`,
  };
}

async function autopilotToggle(t: string): Promise<CommandResult> {
  const off = /\b(off|disable|stop|pause)\b/.test(t);
  const on = /\b(on|enable|start|resume)\b/.test(t);
  if (!off && !on) {
    const s = getAutopilotSettings();
    return {
      intent: 'autopilot',
      changed: false,
      reply: `Autopilot is ${s.enabled ? 'on' : 'off'}. It adds a buffer after anything predicted to drain ${s.costThreshold}% or more.`,
    };
  }
  saveAutopilotSettings({ enabled: on && !off });
  if (on && !off) {
    const r = await runAutopilot();
    return { intent: 'autopilot', changed: true, reply: `Autopilot is on. I added ${r.created} recharge block${r.created === 1 ? '' : 's'}.` };
  }
  return { intent: 'autopilot', changed: true, reply: "Autopilot is off. I'll keep the blocks you have but won't add new ones." };
}

async function removeBuffer(t: string): Promise<CommandResult> {
  const blocks = db
    .prepare(
      `SELECT rb.*, e.title AS after_title FROM recovery_blocks rb JOIN events e ON e.id = rb.after_event_id
       WHERE rb.status = 'accepted' AND rb.end > ? ORDER BY rb.start ASC`
    )
    .all(new Date().toISOString()) as (BlockRow & { after_title: string })[];
  if (blocks.length === 0) return { intent: 'remove_buffer', changed: false, reply: "You don't have any upcoming recharge blocks." };

  const asEvents = blocks.map((b) => ({ id: b.after_event_id, title: b.after_title, start: b.start, end: b.end, activity_type: '' }) as EventRow);
  const day = parseDay(t, new Date());
  const match = findEvent(t, asEvents) ?? (day ? asEvents.find((e) => new Date(e.start).toDateString() === day.toDateString()) : null);
  const block = match ? blocks.find((b) => b.after_event_id === match.id && b.start === match.start) : blocks.length === 1 ? blocks[0] : null;
  if (!block) {
    return {
      intent: 'remove_buffer',
      changed: false,
      reply: `Which one? You have blocks after ${blocks.slice(0, 4).map((b) => `${b.after_title} ${dayName(b.start)}`).join(', ')}.`,
    };
  }
  await declineBlock(block.id);
  return {
    intent: 'remove_buffer',
    changed: true,
    reply: `Removed the recharge block after ${block.after_title} ${dayName(block.start)}. I won't add it back.`,
  };
}

async function addBuffer(t: string): Promise<CommandResult> {
  const minutes = parseDurationMinutes(t) ?? 120;
  const events = upcomingEvents();
  const afterPart = t.split(/\bafter\b/)[1] ?? t;
  let target = findEvent(afterPart, events);
  if (!target) {
    const day = parseDay(t, new Date());
    if (day) {
      const sameDay = events.filter((e) => new Date(e.start).toDateString() === day.toDateString());
      target = sameDay[sameDay.length - 1] ?? null; // "protect Friday" -> after Friday's last thing
    }
  }
  if (!target) return { intent: 'add_buffer', changed: false, reply: 'After which event? Say something like "block 2 hours after the offsite".' };

  const block = await requestBlockAfter(target.id, minutes);
  if (!block) return { intent: 'add_buffer', changed: false, reply: "I couldn't find that event anymore." };
  const google = block.google_event_id ? ' and on your Google Calendar' : '';
  return {
    intent: 'add_buffer',
    changed: true,
    reply: `Done. ${durationWords(minutes)} of recharge time after ${target.title}, ${dayName(block.start)} from ${timeOf(block.start)} to ${timeOf(
      block.end
    )}, blocked here${google}.`,
  };
}

function hypotheticalEvent(t: string): { row: EventRow; personIds: number[]; title: string } {
  const people = db.prepare('SELECT id, display_name FROM people').all() as { id: number; display_name: string }[];
  const names = detectPeopleMentioned(t);
  const personIds = names.map((n) => closestNameMatch(n, people)?.id).filter((x): x is number => x !== undefined);
  const activity = detectActivityType(t);
  const day = parseDay(t, new Date()) ?? new Date();
  const start = new Date(day);
  start.setHours(19, 0, 0, 0);
  const kind = t.match(/\b(lunch|brunch|breakfast|coffee|drinks|dinner|party|date|call|game night|movie|concert|birthday|wedding)\b/)?.[1] ?? activity;
  const title = names.length ? `${kind} with ${names.join(' and ')}` : kind;
  return {
    row: {
      id: -1,
      title,
      start: start.toISOString(),
      end: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
      activity_type: activity,
      group_size: personIds.length + 1,
      is_work: 0,
      source: 'manual',
      mandatory: 0,
    },
    personIds,
    title,
  };
}

/** "Should I go to X?" / "Can I handle a party Saturday?" — uses the real event if it's on
 * the calendar, otherwise estimates a hypothetical one, then weighs it against that day. */
function shouldIGo(t: string): CommandResult {
  // Only treat it as an existing event if its name was actually said ("should I go to the
  // wedding"); "drinks with Blerina" is a new idea even if Blerina is at the wedding.
  const candidate = findEvent(t, upcomingEvents(), false);
  const titleSaid =
    candidate &&
    candidate.title
      .toLowerCase()
      .split(/[^a-zà-ſ0-9]+/)
      .some((w) => w.length >= 3 && !STOPWORDS.has(w) && new RegExp(`\\b${w}`).test(t));
  const existing = titleSaid ? candidate : null;
  const { forecast } = computeWeek();
  let cost: number;
  let label: string;
  let dayIso: string;

  if (existing) {
    cost = predictEventCost(existing, getAttendeeIds(existing.id)).predictedCost;
    label = existing.title;
    dayIso = existing.start;
  } else {
    const h = hypotheticalEvent(t);
    cost = predictEventCost(h.row, h.personIds).predictedCost;
    label = `a ${h.title}`;
    dayIso = h.row.start;
  }

  const d = new Date(dayIso);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = forecast.find((f) => f.date === key);
  // The forecast already includes a calendar event's cost; a hypothetical one comes on top.
  const after = day ? (existing ? day.endOfDayBattery : day.endOfDayBattery - cost) : null;

  let verdict: string;
  if (after === null) verdict = `It should cost you ${drainWords(cost)}.`;
  else if (after < 20) verdict = `You'd end ${dayName(dayIso)} at about ${pct(Math.max(after, 0))}. I'd skip it or keep it short.`;
  else if (after < 40) verdict = `You'd end ${dayName(dayIso)} around ${pct(after)}. Doable, but protect some time after it.`;
  else verdict = `You'd still end ${dayName(dayIso)} around ${pct(after)}. Go for it.`;

  return { intent: 'should_i', changed: false, reply: cost < 0 ? `${label} should recharge you about ${pct(-cost)}. Go for it.` : `${label} looks like ${drainWords(cost)} of drain. ${verdict}` };
}

async function deleteEvent(t: string): Promise<CommandResult> {
  const target = findEvent(t, upcomingEvents(), true, 2);
  if (!target) return { intent: 'delete_event', changed: false, reply: "I couldn't tell which event you mean. Try including its name and day." };

  pending = {
    describe: `delete ${target.title}`,
    expires: Date.now() + 2 * 60_000,
    run: async () => {
      const row = db.prepare('SELECT calendar_id FROM events WHERE id = ?').get(target.id) as { calendar_id: string | null } | undefined;
      if (!row) return { intent: 'delete_event', changed: false, reply: 'That event is already gone.' };
      if (isGoogleConnected()) {
        await deleteBlocksOnGoogleForEvent(target.id);
        if (row.calendar_id && !row.calendar_id.startsWith('routine-')) {
          await deleteEventFromGoogle(row.calendar_id).catch(() => undefined);
        }
      }
      skipOccurrence(target.id);
      db.prepare('DELETE FROM events WHERE id = ?').run(target.id);
      await runAutopilot();
      return { intent: 'delete_event', changed: true, reply: `Deleted ${target.title}${isGoogleConnected() ? ', also from Google Calendar' : ''}.` };
    },
  };
  return {
    intent: 'delete_event',
    changed: false,
    awaitingConfirmation: true,
    reply: `Delete ${target.title} ${dayName(target.start)} at ${timeOf(target.start)}? Say yes to confirm.`,
  };
}

async function logEvent(text: string, t: string): Promise<CommandResult> {
  const candidates = recentUnrated();
  const matched = findEvent(t, candidates);
  const target = matched ?? candidates[0];
  if (!target) return { intent: 'log', changed: false, reply: "There's nothing waiting for a rating right now." };

  const namedSomething = detectActivityType(t) !== 'meeting' || detectPeopleMentioned(t).length > 0;
  if (!matched && namedSomething) {
    // They named something specific we can't find: don't silently log the wrong event.
    pending = { describe: `log that for ${target.title}`, expires: Date.now() + 2 * 60_000, run: () => saveLog(text, target) };
    return {
      intent: 'log',
      changed: false,
      awaitingConfirmation: true,
      reply: `I couldn't find that among your unrated events. The most recent one is ${target.title}. Log it for that? Say yes or no.`,
    };
  }
  return saveLog(text, target);
}

async function saveLog(text: string, target: EventRow): Promise<CommandResult> {
  const extracted = await extractFromVoiceTranscript(text);
  applyRating(target.id, {
    stars: extracted.stars,
    batteryDelta: extracted.batteryDelta,
    tags: extracted.tags,
    description: extracted.summary,
    source: 'voice',
  });
  await runAutopilot();
  const effect = extracted.batteryDelta >= 0 ? `recharged you about ${pct(extracted.batteryDelta)}` : `cost you about ${pct(-extracted.batteryDelta)}`;
  return {
    intent: 'log',
    changed: true,
    reply: `Logged ${target.title}: ${extracted.stars} stars, and it ${effect}. I'll use that for future predictions.`,
  };
}

async function addEvent(text: string): Promise<CommandResult> {
  const t = normalizeSpoken(text);
  const cleaned = text.replace(/^\s*(hey\s+)?(please\s+)?(add|schedule|book|put|create|plan|set up)\s+(an?\s+|in\s+)?/i, '');
  const draft = await extractNewEventFromTranscript(cleaned);
  const people = db.prepare('SELECT id, display_name FROM people').all() as { id: number; display_name: string }[];

  // Match names now, but create nobody until you say yes.
  const matched: { id: number; display_name: string }[] = [];
  const newNames: string[] = [];
  for (const n of draft.peopleMentioned) {
    const m = closestNameMatch(n, people);
    if (m && !matched.some((x) => x.id === m.id)) matched.push(m);
    else if (!m) newNames.push(n);
  }
  const names = [...matched.map((m) => m.display_name), ...newNames];
  const spokenKind = t.match(/\b(lunch|brunch|breakfast|coffee|drinks|dinner|party|date|call|meeting|game night|movie|concert|birthday|wedding)\b/)?.[1] ?? draft.activityType;
  const kind = spokenKind.charAt(0).toUpperCase() + spokenKind.slice(1);
  const joined = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const title = names.length ? `${kind} with ${joined}` : kind;

  // Preview: predicted cost and the buffer the autopilot would add, from who's coming.
  const preview: EventRow = {
    id: -1,
    title,
    start: draft.start,
    end: draft.end,
    activity_type: draft.activityType,
    group_size: names.length + 1,
    is_work: 0,
    source: 'manual',
    mandatory: 0,
  };
  const matchedIds = matched.map((m) => m.id);
  const cost = predictEventCost(preview, matchedIds).predictedCost;
  const settings = getAutopilotSettings();
  const personReason = cost >= 10 ? bufferReason(matchedIds) : null;
  const plannedBuffer =
    settings.enabled && (cost >= settings.costThreshold || personReason)
      ? personReason
        ? Math.max(60, bufferMinutesFor(cost))
        : bufferMinutesFor(cost)
      : 0;
  const about = matched
    .map((m) => {
      const eff = traitsOf(m.id).effective;
      return eff.length ? `${m.display_name} is usually ${eff.map((x) => TRAITS[x].label.toLowerCase()).join(' and ')} for you.` : '';
    })
    .filter(Boolean)
    .join(' ');
  const newText = newNames.length ? ` ${newNames.join(' and ')} ${newNames.length === 1 ? 'is' : 'are'} new; I'll add ${newNames.length === 1 ? 'them' : 'them'} to People.` : '';
  const bufferPlan = plannedBuffer ? ` I'll protect ${durationWords(plannedBuffer)} after it${personReason && cost < settings.costThreshold ? ' because of who is coming' : ''}.` : '';

  pending = {
    describe: `add ${title}`,
    expires: Date.now() + 3 * 60_000,
    run: async () => {
      const personIds = resolveOrCreatePeople(draft.peopleMentioned, (n) => closestNameMatch(n, people));
      const { row, googleSync } = await createEventRecord({
        title,
        start: draft.start,
        end: draft.end,
        activity_type: draft.activityType,
        person_ids: personIds,
      });
      await runAutopilot();
      const block = blockFor(row.id);
      const bufferText = block
        ? ` Recharge time is blocked ${timeOf(block.start)} to ${timeOf(block.end)}.`
        : '';
      const isPast = new Date(row.end) < new Date();
      return {
        intent: 'add_event',
        changed: true,
        reply: `Added${googleSync.pushed ? ', also on Google Calendar' : ''}.${bufferText}${isPast ? " Tell me how it went and I'll log it." : ''}`,
      };
    },
  };

  return {
    intent: 'add_event',
    changed: false,
    awaitingConfirmation: true,
    reply: `${title}, ${dayName(draft.start)} from ${timeOf(draft.start)} to ${timeOf(draft.end)}. ${effectWords(cost).charAt(0).toUpperCase()}${effectWords(cost).slice(1)}. ${about}${newText}${bufferPlan} Should I add it?`.replace(/\s+/g, ' '),
  };
}

// "I'm exhausted" / "I feel great": a self-report that pulls the battery toward reality.
function energyLevelFrom(t: string): number | null {
  if (/\bnot (so |that |very )?(good|great|well)\b/.test(t)) return 2;
  if (/\b(exhausted|drained|dead|wiped|burnt? out|empty|done)\b/.test(t)) return 1;
  if (/\b(tired|low|meh|sleepy|worn out|sluggish)\b/.test(t)) return 2;
  if (/\b(ok|okay|fine|alright|so so|average)\b/.test(t)) return 3;
  if (/\b(good|rested|decent|well)\b/.test(t)) return 4;
  if (/\b(great|energized|amazing|fantastic|awesome|full of energy|recharged)\b/.test(t)) return 5;
  return null;
}

async function energyCheckin(level: number): Promise<CommandResult> {
  recordEnergy(level, 'voice');
  await runAutopilot();
  const { batteryNow, forecast } = computeWeek();
  const advice =
    level <= 2
      ? forecast[0]?.willingness.label === 'Low'
        ? " I'd keep tonight free."
        : ' Go easy on extra plans today.'
      : level >= 4
        ? ' Good day to see people if you want to.'
        : '';
  const followUp = await reactToEnergy(level);
  return { intent: 'energy', changed: true, reply: `Got it, I've updated your battery to about ${pct(batteryNow)}.${followUp || advice}` };
}

async function moveCommand(t: string): Promise<CommandResult> {
  const [what, where = ''] = t.replace(/^(move|reschedule|push|shift)\s+/, '').split(/\s+to\s+(?=\S)/);
  const target = findEvent(what, upcomingEvents(), false, 2);
  if (!target) return { intent: 'move', changed: false, reply: 'Which event should I move? Say its name, like "move dinner with Ana to Saturday".' };
  if (!isMovable(target)) {
    return {
      intent: 'move',
      changed: false,
      reply: `${target.title} has other people invited or is a routine, so reschedule it with them in Google Calendar; I'll pick up the change automatically.`,
    };
  }
  const day = parseDay(where, new Date());
  const hasClock = /\bat \d|\b\d{1,2}(:\d{2})?\s*(am|pm)\b/.test(where);
  if (!day && !hasClock) return { intent: 'move', changed: false, reply: `To when? For example "move ${target.title.toLowerCase()} to Saturday at 6".` };

  let newStart: Date;
  if (hasClock) {
    newStart = parseTimespan(where, new Date(), { activityType: target.activity_type }).start;
  } else {
    const old = new Date(target.start);
    newStart = new Date(day!);
    newStart.setHours(old.getHours(), old.getMinutes(), 0, 0);
  }
  const r = await moveEvent(target, newStart);
  const google = r.googleError ? ` (Google Calendar didn't update: ${r.googleError})` : isGoogleConnected() ? ', also on Google Calendar' : '';
  return {
    intent: 'move',
    changed: true,
    reply: `Moved ${target.title} to ${dayName(r.start)} at ${timeOf(r.start)}${google}. Recharge time follows it automatically.`,
  };
}

async function rebalanceCommand(): Promise<CommandResult> {
  const plan = planFixes();
  if (plan.proposals.length === 0) return { intent: 'rebalance', changed: false, reply: plan.message };
  const doable = plan.proposals.filter((p) => p.canApply);
  const lines = plan.proposals.map((p, i) => `${i + 1}. ${p.summary}`).join(' ');
  if (doable.length === 0) return { intent: 'rebalance', changed: false, reply: `${plan.message} ${lines}` };
  pending = {
    describe: 'apply those changes',
    expires: Date.now() + 3 * 60_000,
    run: async () => {
      const done: string[] = [];
      for (const p of doable) done.push((await applyFix(p)).message);
      return { intent: 'rebalance', changed: true, reply: done.join(' ') };
    },
  };
  return {
    intent: 'rebalance',
    changed: false,
    awaitingConfirmation: true,
    reply: `${plan.message} ${lines} Should I make ${doable.length === 1 ? 'that change' : `the ${doable.length} changes I can do`}?`,
  };
}

async function restoreCommand(t: string): Promise<CommandResult> {
  const parked = listParked();
  if (parked.length === 0) return { intent: 'restore', changed: false, reply: "You don't have any cancelled plans parked." };
  const name = t.replace(/^.*?\b(bring back|restore|reschedule my cancelled|uncancel)\s*/, '').trim();
  const words = name.split(/\s+/).filter((w) => w.length > 2);
  const pick = parked.find((p) => words.some((w) => p.title.toLowerCase().includes(w))) ?? (words.length === 0 ? parked[0] : undefined);
  if (!pick) return { intent: 'restore', changed: false, reply: `Parked plans: ${parked.map((p) => p.title).join(', ')}. Which one?` };
  const day = parseDay(name, new Date());
  const r = await restoreParked(pick.id, day ? dateKey(day) : undefined);
  return { intent: 'restore', changed: r.ok, reply: r.message };
}

function whyDayCommand(t: string): CommandResult {
  const day = parseDay(t, new Date()) ?? new Date();
  const d = explainDay(dateKey(day));
  if (!d) return { intent: 'why_day', changed: false, reply: 'I only forecast the next 7 days.' };
  return { intent: 'why_day', changed: false, reply: d.why.join(' ') };
}

// ---- router ------------------------------------------------------------------------------

export async function handleCommand(text: string): Promise<CommandResult> {
  const raw = (text ?? '').trim();
  if (!raw) return helpReply();
  const t = normalizeSpoken(raw);

  if (pending && pending.expires > Date.now()) {
    if (/^(yes|yeah|yep|yup|confirm|do it|sure|ok|okay|go ahead)\b/.test(t)) {
      const action = pending;
      pending = null;
      return action.run();
    }
    if (/^(no|nope|cancel|never ?mind|don'?t|stop)\b/.test(t)) {
      const what = pending.describe;
      pending = null;
      return { intent: 'confirm', changed: false, reply: `Okay, I won't ${what}.` };
    }
  }
  pending = null;
  if (/^(yes|yeah|yep|no|nope|ok|okay|thanks|thank you|cool)\b/.test(t) && t.split(' ').length <= 3) {
    return { intent: 'ack', changed: false, reply: 'Okay.' };
  }

  const isBufferWord = /\b(buffer|block|recharge|recovery|me time|downtime|break)\b/.test(t);

  if (/\b(help|what can (you|i) (do|say))\b/.test(t)) return helpReply();
  if (/\b(brief me|briefing|good morning|what'?s (my|on) (day|today)|plan for today|how does (my|the) day look)\b/.test(t)) {
    const b = buildBriefing('morning');
    return { intent: 'briefing', changed: false, reply: b.body };
  }
  if (/\b(bring back|restore|uncancel)\b/.test(t)) return restoreCommand(t);
  if (/\b(why|explain)\b/.test(t) && /\b(red|low|drain\w*|battery|tired|busy|heavy|day|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(t)) return whyDayCommand(t);
  if (/\b(rebalance|lighten|too (much|busy)|what should i (move|cancel)|fix my (week|day|schedule))\b/.test(t)) return rebalanceCommand();
  if (/^(move|reschedule|push|shift)\b/.test(t)) return moveCommand(t);
  {
    // "I'm exhausted", "I feel great", "my energy is low" (not "it was exhausting": that's a log)
    const aboutMe = /^(i'?m|i am|i feel|feeling|i'?m feeling|my energy( is)?|energy)\b/.test(t) && !/\b(it|that|the \w+) was\b/.test(t);
    const level = aboutMe ? energyLevelFrom(t) : null;
    if (level !== null) return energyCheckin(level);
  }
  if (/\bauto ?pilot\b/.test(t)) return autopilotToggle(t);
  if (/\b(remove|delete|cancel|drop|clear|don'?t (need|want))\b/.test(t) && isBufferWord) return removeBuffer(t);
  if (/^(should i|can i|could i|do i have|is it (ok|okay|a good idea)|am i up for)\b/.test(t)) return shouldIGo(t);
  if (/\b(block|protect|keep .* free|add (a |some )?(buffer|break|recharge|recovery|downtime))\b/.test(t) && (isBufferWord || /\bafter\b/.test(t) || /\bprotect\b/.test(t)))
    return addBuffer(t);
  if (/^(cancel|delete|remove|drop|clear)\b/.test(t)) return deleteEvent(t);
  if (/\b(week|overbooked|red days?|busy days?|which days?)\b/.test(t) && !/^(add|schedule|book|put)\b/.test(t)) return weekReply();
  if (/\b(battery|energy level|how am i( doing)?|how'?s my (day|battery|energy)|status)\b/.test(t) && !/^(add|schedule|book|put)\b/.test(t))
    return statusReply();
  if (/^(log|rate)\b/.test(t) || /\b(it was|that was|was (so |really |pretty )?(great|fun|awful|exhausting|draining|tiring|nice|good|bad|boring|amazing|okay|ok)|i'?m (so |really )?(exhausted|drained|tired|wiped|energized)|felt)\b/.test(t))
    return logEvent(raw, t);
  if (/^(add|schedule|book|put|create|plan|set up|i have|i'?ve got|i'?m (meeting|seeing|going))\b/.test(t)) return addEvent(raw);

  // Last resort: anything that names a time or day plus an activity/person reads as "add".
  if ((parseDay(t, new Date()) || /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\bat \d/.test(t)) && (/\bwith\b/.test(t) || detectActivityType(t) !== 'meeting')) {
    return addEvent(raw);
  }
  return {
    intent: 'unknown',
    changed: false,
    reply: 'Sorry, I didn\'t catch that. Try "add dinner with Ana Friday at 7", "how\'s my battery", or "what can you do".',
  };
}
