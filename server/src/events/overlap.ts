// Plans shouldn't sit on top of each other. Every way of adding or moving a plan checks here
// first: the form and the phone app (which offer the next free time), voice ("…overlaps
// with your lecture, should I make it 11 instead?"), Fix my week's moves, bringing a parked
// plan back, and saying yes to a WhatsApp invite. Sleep and all-day entries (holidays,
// birthdays from Google) don't count as busy.
import { db } from '../db/client.js';

export interface Clash {
  id: number;
  title: string;
  start: string;
  end: string;
}

const ALL_DAY_MS = 20 * 3_600_000;

/** The first plan that overlaps [start, end), not counting `excludeId` (the plan being moved). */
export function findOverlap(start: string, end: string, excludeId?: number): Clash | null {
  const rows = db
    .prepare(
      `SELECT id, title, start, end FROM events
       WHERE start < ? AND end > ? AND id != ? AND activity_type != 'sleep'
       ORDER BY start`
    )
    .all(new Date(end).toISOString(), new Date(start).toISOString(), excludeId ?? -1) as Clash[];
  return rows.find((r) => new Date(r.end).getTime() - new Date(r.start).getTime() < ALL_DAY_MS) ?? null;
}

/** The nearest free time for the same length on the same day: right after whatever is in
 * the way or right before it (in 15-minute steps), whichever is closer to the time you
 * asked for. Starts no earlier than 7 AM and ends by 1 AM. Null if the day has no room. */
export function nextFreeSlot(start: string, end: string, excludeId?: number): { start: string; end: string } | null {
  const want = new Date(start).getTime();
  const len = new Date(end).getTime() - want;
  const dayStart = new Date(start);
  dayStart.setHours(0, 0, 0, 0);
  const earliest = dayStart.getTime() + 7 * 3_600_000;
  const latestEnd = dayStart.getTime() + 25 * 3_600_000; // 1 AM
  const Q = 900_000;
  const free = (s: number) => s >= earliest && s + len <= latestEnd && !findOverlap(new Date(s).toISOString(), new Date(s + len).toISOString(), excludeId);

  // Later: hop past whatever is in the way.
  let after: number | null = null;
  let s = want;
  for (let i = 0; i < 24 && s + len <= latestEnd; i++) {
    const clash = findOverlap(new Date(s).toISOString(), new Date(s + len).toISOString(), excludeId);
    if (!clash) {
      if (s >= earliest) after = s;
      break;
    }
    s = Math.ceil(new Date(clash.end).getTime() / Q) * Q;
  }
  // Earlier: end where whatever is in the way starts.
  let before: number | null = null;
  let e = want + len;
  for (let i = 0; i < 24; i++) {
    const clash = findOverlap(new Date(e - len).toISOString(), new Date(e).toISOString(), excludeId);
    if (!clash) {
      if (free(e - len)) before = e - len;
      break;
    }
    e = Math.floor(new Date(clash.start).getTime() / Q) * Q;
    if (e - len < earliest) break;
  }
  const pick = [after, before].filter((x): x is number => x !== null).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
  return pick === undefined ? null : { start: new Date(pick).toISOString(), end: new Date(pick + len).toISOString() };
}

/** "7 PM", "7:30 PM". */
export const hm = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', d.getMinutes() ? { hour: 'numeric', minute: '2-digit' } : { hour: 'numeric' });
};

/** "Lecture at uni (9–11 AM)". */
export function clashText(c: Clash): string {
  return `${c.title} (${hm(c.start)}–${hm(c.end)})`;
}
