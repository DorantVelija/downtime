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
  created_at: string;
}

export function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Expands every active routine into concrete `events` rows for each matching day in
 * [from, to], idempotently (key = routine-<id>-<date>), so the prediction/battery pipeline
 * treats routine occurrences like any other event.
 *
 * Never creates occurrences before the routine existed (the old behaviour backfilled a
 * month of past lectures into the unrated queue as soon as the Log tab loaded), and never
 * re-creates a single occurrence you deleted (routine_skips). */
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
  const isSkipped = db.prepare('SELECT 1 FROM routine_skips WHERE routine_id = ? AND date = ?');

  for (const routine of routines) {
    const days = new Set(routine.days_of_week.split(','));
    // created_at is UTC 'YYYY-MM-DD HH:MM:SS'; start from that local day.
    const created = new Date(`${routine.created_at.replace(' ', 'T')}Z`);
    created.setHours(0, 0, 0, 0);
    const cursor = new Date(Math.max(from.getTime(), created.getTime()));
    cursor.setHours(0, 0, 0, 0);
    const end = new Date(to);

    while (cursor <= end) {
      const key = dateKey(cursor);
      if (days.has(DAY_KEYS[cursor.getDay()]) && !isSkipped.get(routine.id, key)) {
        const [h, m] = routine.start_time.split(':').map(Number);
        const start = new Date(cursor);
        start.setHours(h, m, 0, 0);
        const occEnd = new Date(start.getTime() + routine.duration_hours * 3_600_000);

        upsert.run(
          `routine-${routine.id}-${key}`,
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

/** Removes not-yet-started occurrences of a routine (used when it's edited, so changed
 * days/times don't leave stale copies behind). */
export function removeFutureOccurrences(routineId: number): void {
  db.prepare('DELETE FROM events WHERE routine_id = ? AND start > ? AND id NOT IN (SELECT event_id FROM ratings)').run(
    routineId,
    new Date().toISOString()
  );
}

/** Deleting a routine: every unrated occurrence goes (past ones too, so nothing lingers in
 * the Log); occurrences you rated stay, since that's real data the model learned from. */
export function removeAllUnratedOccurrences(routineId: number): void {
  db.prepare('DELETE FROM events WHERE routine_id = ? AND id NOT IN (SELECT event_id FROM ratings)').run(routineId);
}

/** Deleting one occurrence ("no uni on Monday"): remember it so it isn't re-created. */
export function skipOccurrence(eventId: number): void {
  const row = db.prepare('SELECT routine_id, start FROM events WHERE id = ?').get(eventId) as
    | { routine_id: number | null; start: string }
    | undefined;
  if (!row?.routine_id) return;
  const date = dateKey(new Date(row.start));
  db.prepare('INSERT OR IGNORE INTO routine_skips (routine_id, date) VALUES (?, ?)').run(row.routine_id, date);
  // ...and that day goes from Google Calendar too.
  const routineId = row.routine_id;
  import('../calendar/routineSync.js')
    .then((m) => m.skipRoutineDay(routineId, date))
    .catch((err) => console.warn('[routines] removing the day on Google failed:', err instanceof Error ? err.message : err));
}
