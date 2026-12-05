import cron from 'node-cron';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { syncGoogleCalendar } from '../calendar/sync.js';
import { runAutopilot } from '../autopilot/recovery.js';

/** Mirrors the spec's "n8n: Google Calendar trigger every 15 min" — done with our own cron
 * instead of n8n, pulling a 30-day-back/14-day-forward window each time. */
export function startCalendarSyncScheduler(): void {
  cron.schedule('*/15 * * * *', async () => {
    if (isGoogleConnected()) {
      try {
        const { synced, removed, pushed } = await syncGoogleCalendar(new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() + 14 * 86_400_000));
        console.log(`[calendar-sync] synced ${synced} events, removed ${removed} deleted on Google, added ${pushed} missing to Google`);
      } catch (err) {
        console.warn('[calendar-sync] failed:', err instanceof Error ? err.message : err);
      }
    }
    // Sync -> predict -> protect: every new or moved event gets its buffer without anyone opening the app.
    try {
      await runAutopilot();
    } catch (err) {
      console.warn('[autopilot] failed:', err instanceof Error ? err.message : err);
    }
  });
  console.log('[scheduler] Google Calendar sync + autopilot cron started (every 15 min)');
}
