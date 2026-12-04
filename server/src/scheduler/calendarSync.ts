import cron from 'node-cron';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { syncGoogleCalendar } from '../calendar/sync.js';

/** Mirrors the spec's "n8n: Google Calendar trigger every 15 min" — done with our own cron
 * instead of n8n, pulling a 30-day-back/14-day-forward window each time. */
export function startCalendarSyncScheduler(): void {
  cron.schedule('*/15 * * * *', async () => {
    if (!isGoogleConnected()) return;
    try {
      const { synced } = await syncGoogleCalendar(new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() + 14 * 86_400_000));
      console.log(`[calendar-sync] synced ${synced} events`);
    } catch (err) {
      console.warn('[calendar-sync] failed:', err instanceof Error ? err.message : err);
    }
  });
  console.log('[scheduler] Google Calendar sync cron started (every 15 min)');
}
