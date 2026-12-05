// Planning helpers shared by the voice assistant and the daily briefing:
//  - findRebalance(): on an overbooked day, which optional plan to move, and to which day,
//    so both days end up OK.
//  - moveEvent(): actually moves one (here + on Google Calendar), then lets the autopilot
//    re-protect around the new time.
//  - buildBriefing(): the morning/evening summary text.
import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { computeWeek } from '../scoring/forecast.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { updateEventTimesOnGoogle } from '../calendar/sync.js';
import { runAutopilot } from '../autopilot/recovery.js';
import { dateKey } from '../routines/materialize.js';

export interface Rebalance {
  event: EventRow;
  cost: number;
  fromDate: string; // YYYY-MM-DD
  fromBattery: number;
  toDate: string;
  toBattery: number; // that day's end battery *after* the move
}

export function dayWord(date: string): string {
  const today = dateKey(new Date());
  const t = new Date();
  t.setDate(t.getDate() + 1);
  if (date === today) return 'today';
  if (date === dateKey(t)) return 'tomorrow';
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' });
}

/** Can the app move this event by itself? Only ones it owns: things you added here (or by
 * voice) and solo Google events. A meeting other people were invited to has to be
 * rescheduled with them, not silently moved on your side. */
export function isMovable(event: EventRow): boolean {
  if (event.mandatory || event.source === 'routine') return false;
  if (event.source === 'manual') return true; // you added it here, so it's yours to move
  return event.group_size <= 1; // solo calendar/demo events; group meetings need the others
}

export function findRebalance(): Rebalance | null {
  const { forecast, events, simEvents } = computeWeek();
  const red = forecast.filter((d) => d.overbooked);
  if (red.length === 0) return null;

  for (const day of red) {
    const candidates = events
      .map((e, i) => ({ e, cost: simEvents[i].predictedCost }))
      .filter(({ e, cost }) => dateKey(new Date(e.start)) === day.date && !e.mandatory && e.source !== 'routine' && cost >= 15)
      // Prefer plans the app can move itself (yours, solo), then the heaviest.
      .sort((a, b) => Number(isMovable(b.e)) - Number(isMovable(a.e)) || b.cost - a.cost);
    const pick = candidates[0];
    if (!pick) continue;

    const target = forecast
      .filter((d) => d.date !== day.date && d.date !== dateKey(new Date()) && !d.overbooked && d.endOfDayBattery - pick.cost >= 45)
      .sort((a, b) => b.endOfDayBattery - a.endOfDayBattery)[0];
    if (!target) continue;

    return {
      event: pick.e,
      cost: pick.cost,
      fromDate: day.date,
      fromBattery: day.endOfDayBattery,
      toDate: target.date,
      toBattery: Math.round(target.endOfDayBattery - pick.cost),
    };
  }
  return null;
}

/** Moves an event to another day (same time of day unless a new start is given). */
export async function moveEvent(event: EventRow, newStart: Date): Promise<{ ok: boolean; googleError?: string; start: string; end: string }> {
  const duration = new Date(event.end).getTime() - new Date(event.start).getTime();
  const start = newStart.toISOString();
  const end = new Date(newStart.getTime() + duration).toISOString();
  db.prepare('UPDATE events SET start = ?, end = ? WHERE id = ?').run(start, end, event.id);

  let googleError: string | undefined;
  const row = db.prepare('SELECT calendar_id FROM events WHERE id = ?').get(event.id) as { calendar_id: string | null };
  if (row.calendar_id && isGoogleConnected()) {
    try {
      await updateEventTimesOnGoogle(row.calendar_id, start, end);
    } catch (err) {
      googleError = err instanceof Error ? err.message : String(err);
    }
  }
  await runAutopilot();
  return { ok: true, googleError, start, end };
}

export function buildBriefing(kind: 'morning' | 'evening'): { title: string; body: string } {
  const { batteryNow, forecast, events, simEvents, signals } = computeWeek();
  const target = kind === 'morning' ? forecast[0] : forecast[1];
  const targetDate = target?.date ?? dateKey(new Date());
  const dayEvents = events
    .map((e, i) => ({ e, cost: simEvents[i].predictedCost }))
    .filter(({ e }) => dateKey(new Date(e.start)) === targetDate && e.source !== 'routine');
  const heaviest = [...dayEvents].sort((a, b) => b.cost - a.cost)[0];
  const blocks = (db
    .prepare("SELECT start FROM recovery_blocks WHERE status = 'accepted'")
    .all() as { start: string }[]).filter((b) => dateKey(new Date(b.start)) === targetDate).length;

  const parts: string[] = [];
  if (kind === 'morning') parts.push(`Battery ${batteryNow}%.`);
  parts.push(
    dayEvents.length
      ? `${dayEvents.length} plan${dayEvents.length === 1 ? '' : 's'} ${dayWord(targetDate)}${heaviest ? `; heaviest is ${heaviest.e.title}` : ''}.`
      : `Nothing social ${dayWord(targetDate)}, a good day to recharge.`
  );
  if (target) parts.push(`Forecast to end at ${target.endOfDayBattery}%${target.overbooked ? ' (in the red)' : ''}.`);
  if (blocks) parts.push(`${blocks} recharge block${blocks === 1 ? '' : 's'} protected.`);
  if (kind === 'morning' && target) parts.push(`Willingness for extra plans: ${target.willingness.label.toLowerCase()}.`);
  if (signals.reasons.length && kind === 'morning') parts.push(`Signals: ${signals.reasons.join('; ')}.`);

  const rebalance = findRebalance();
  if (rebalance) {
    parts.push(
      `Tip: move ${rebalance.event.title} from ${dayWord(rebalance.fromDate)} to ${dayWord(rebalance.toDate)} ` +
        `(say "move ${rebalance.event.title.toLowerCase()} to ${dayWord(rebalance.toDate)}").`
    );
  }

  const title =
    kind === 'morning'
      ? `Good morning: ${target?.overbooked ? 'heavy day ahead' : 'your day at a glance'}`
      : `Tomorrow: ${target?.overbooked ? 'heavy day, take it easy tonight' : 'looks manageable'}`;
  return { title, body: parts.join(' ') };
}

export interface DayExplanation {
  date: string;
  label: string;
  startBattery: number;
  endBattery: number;
  overbooked: boolean;
  willingness: { score: number; label: string };
  mandatoryHours: number;
  freeHours: number;
  recoveryFromFreeTime: number;
  items: {
    id: number;
    title: string;
    start: string;
    end: string;
    cost: number;
    explanation: string;
    mandatory: boolean;
    routine: boolean;
    canChange: boolean;
  }[];
  blocks: { start: string; end: string; reason: string | null }[];
  why: string[];
}

/** Everything behind one day's forecast bar: where you start, what drains, what
 * recharges, how much free time gives back, and what could be changed. */
export function explainDay(date: string): DayExplanation | null {
  const { batteryNow, forecast, events, simEvents, signals } = computeWeek();
  const idx = forecast.findIndex((d) => d.date === date);
  if (idx < 0) return null;
  const day = forecast[idx];
  const startBattery = idx === 0 ? batteryNow : forecast[idx - 1].endOfDayBattery;
  const rate = (db.prepare('SELECT recovery_rate_per_hour AS r FROM users WHERE id = 1').get() as { r: number }).r;

  const items = events
    .map((e, i) => ({ e, cost: simEvents[i].predictedCost }))
    .filter(({ e }) => dateKey(new Date(e.start)) === date)
    .map(({ e, cost }) => ({
      id: e.id,
      title: e.title,
      start: e.start,
      end: e.end,
      cost: Math.round(cost),
      explanation: predictEventCost(e, getAttendeeIds(e.id)).explanation,
      mandatory: Boolean(e.mandatory),
      routine: e.source === 'routine',
      canChange: !e.mandatory && e.source !== 'routine',
    }));

  const blocks = (db
    .prepare("SELECT start, end, reason FROM recovery_blocks WHERE status = 'accepted' ORDER BY start")
    .all() as { start: string; end: string; reason: string | null }[]).filter((b) => dateKey(new Date(b.start)) === date);

  const drains = items.filter((x) => x.cost > 0).sort((a, b) => b.cost - a.cost);
  const recharges = items.filter((x) => x.cost < 0);
  const drainTotal = drains.reduce((s, x) => s + x.cost, 0);
  const recovery = Math.round(day.freeHours * rate);
  const label = dayWord(date);

  const why: string[] = [];
  why.push(
    idx === 0
      ? `You start at ${startBattery}% right now${signals.reasons.length ? ` (${signals.reasons.join('; ')})` : ''}.`
      : `You start ${label} at about ${startBattery}%, carried over from ${dayWord(forecast[idx - 1].date)}.`
  );
  if (drains.length) {
    const top = drains.slice(0, 3).map((x) => `${x.title} (${x.cost}%${x.mandatory ? ', mandatory' : ''})`);
    why.push(`${drains.length} thing${drains.length === 1 ? ' drains' : 's drain'} about ${drainTotal}%: ${top.join(', ')}.`);
  } else {
    why.push('Nothing on the calendar drains you.');
  }
  const mult = signals.dayAdjust?.drain?.[idx] ?? 1;
  if (mult !== 1 && drains.length) {
    const cause = idx === 0 ? 'your body signals today' : (signals.body.find((b) => b.key === 'cycle') ? 'where you are in your cycle' : 'your body signals');
    why.push(`Plans hit ${mult > 1 ? `${Math.round((mult - 1) * 100)}% harder` : `${Math.round((1 - mult) * 100)}% softer`} than usual because of ${cause}.`);
  }
  if (recharges.length) why.push(`Recharging: ${recharges.map((x) => `${x.title} (+${-x.cost}%)`).join(', ')}.`);
  why.push(`${day.freeHours}h of free time gives back about ${recovery}% (the battery can't go above 100%).`);
  if (blocks.length) why.push(`${blocks.length} recharge block${blocks.length === 1 ? '' : 's'} protected.`);
  if (day.mandatoryHours >= 4) why.push(`${day.mandatoryHours}h of mandatory commitments lowers willingness for extra plans, even if time is free.`);
  if (day.overbooked) {
    const optional = drains.find((x) => x.canChange);
    why.push(
      optional
        ? `It ends in the red. The biggest optional drain is ${optional.title}; "Fix my week" can show what moving or cancelling it would do.`
        : 'It ends in the red, but everything that day is mandatory: protect the evening and get good sleep.'
    );
  } else {
    why.push(`It should end around ${day.endOfDayBattery}%, which is fine.`);
  }

  return {
    date,
    label,
    startBattery,
    endBattery: day.endOfDayBattery,
    overbooked: day.overbooked,
    willingness: day.willingness,
    mandatoryHours: day.mandatoryHours,
    freeHours: day.freeHours,
    recoveryFromFreeTime: recovery,
    items,
    blocks,
    why,
  };
}
