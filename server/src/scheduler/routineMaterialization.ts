import cron from 'node-cron';
import { materializeRoutines } from '../routines/materialize.js';

/** Keeps a rolling 30-day window of routine occurrences materialized, so the calendar
 * always has next month's recurring commitments even if nobody opens the app for a while.
 * Routes also materialize lazily on read, so this is a background top-up, not the only path. */
export function startRoutineMaterializationScheduler(): void {
  cron.schedule('0 3 * * *', () => {
    materializeRoutines(new Date(), new Date(Date.now() + 30 * 86_400_000));
    console.log('[routine-materialization] rolling 30-day window refreshed');
  });
  materializeRoutines(new Date(), new Date(Date.now() + 30 * 86_400_000));
  console.log('[scheduler] routine materialization cron started (daily at 03:00)');
}
