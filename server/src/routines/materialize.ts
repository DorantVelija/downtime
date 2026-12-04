import { db } from '../db/client.js';

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

interface RoutineRow {
  id: number;
  title: string;
  activity_type: string;
  days_of_week: string;
  start_time: string;
  duration_hours: number;
  mandatory: number;
  is_work: number;
  active: number;
}

function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Expands every active routine into concrete `events` rows for each matching day in
 * [from, to], reusing the events table's existing calendar_id uniqueness for idempotent
 * upserts (key = routine-<id>-<date>) — so calling this repeatedly for overlapping ranges
 * never creates duplicates, and the whole existing prediction/battery pipeline just works
 * on routine occurrences the same as any other event. */
export function materializeRoutines(from: Date, to: Date): void {
  const routines = db.prepare('SELECT * FROM routines WHERE active = 1').all() as RoutineRow[];
  if (routines.length === 0) return;

  const upsert = db.prepare(
    `INSERT INTO events
       (calendar_id, title, start, end, activity_type, group_size, is_work, source, routine_id, mandatory)
     VALUES (?, ?, ?, ?, ?, 1, ?, 'routine', ?, ?)
     ON CONFLICT(calendar_id) DO UPDATE SET
       title = excluded.title, start = excluded.start, end = excluded.end,
       activity_type = excluded.activity_type, is_work = excluded.is_work, mandatory = excluded.mandatory`
  );

  for (const routine of routines) {
    const days = new Set(routine.days_of_week.split(','));
    const cursor = new Date(from);
    cursor.setHours(0, 0, 0, 0);
    const end = new Date(to);

    while (cursor <= end) {
      if (days.has(DAY_KEYS[cursor.getDay()])) {
        const [h, m] = routine.start_time.split(':').map(Number);
        const start = new Date(cursor);
        start.setHours(h, m, 0, 0);
        const occEnd = new Date(start.getTime() + routine.duration_hours * 3_600_000);
        const calendarId = `routine-${routine.id}-${dateKey(cursor)}`;

        upsert.run(
          calendarId,
          routine.title,
          start.toISOString(),
          occEnd.toISOString(),
          routine.activity_type,
          routine.is_work,
          routine.id,
          routine.mandatory
        );
      }
      cursor.setDate(cursor.getDate() + 1);
    }
  }
}

/** Removes future (not-yet-started) occurrences of a routine — used when it's deleted or
 * deactivated, so it stops cluttering the upcoming week without rewriting history. */
export function removeFutureOccurrences(routineId: number): void {
  db.prepare("DELETE FROM events WHERE routine_id = ? AND start > datetime('now')").run(routineId);
}
