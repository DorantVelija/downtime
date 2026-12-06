import cron from 'node-cron';
import { db } from '../db/client.js';
import { notify } from '../notifications.js';
import { estimateRating, estimateText, worthWaiting, type RatingEstimate } from '../learning/autoRating.js';

const PROMPT_DELAY_MIN = 15;
const NUDGE_LOOKBACK_HOURS = 24; // don't nudge about things that ended days ago

interface DueEvent {
  id: number;
  title: string;
  start?: string;
}

/** The Log tab's unrated queue: events that ended >= 15 min ago, within the last 2 weeks,
 * with no rating and not skipped. Routines (uni, work, sleep...) are never asked about:
 * they repeat every week, so asking each time is noise. Rate one from the Week tab if a
 * particular day was unusual. */
function findDuePrompts(): DueEvent[] {
  const cutoff = new Date(Date.now() - PROMPT_DELAY_MIN * 60_000).toISOString();
  const oldest = new Date(Date.now() - 14 * 86_400_000).toISOString();
  return db
    .prepare(
      `SELECT e.id, e.title, e.start FROM events e
       LEFT JOIN ratings r ON r.event_id = e.id
       WHERE e.end <= ? AND e.end >= ? AND r.event_id IS NULL
         AND e.source != 'routine' AND e.prompt_dismissed = 0
       ORDER BY e.end DESC`
    )
    .all(cutoff, oldest) as DueEvent[];
}

/** Every minute: events that just ended (15 min ago, within the last day) and aren't
 * routines (nobody wants "how was sleep?") get exactly one nudge, stored as a
 * notification. The client turns it into a toast + browser notification with a
 * "Rate now" / "Check in by voice" action. Deduped in the DB, so restarts don't re-nudge. */
export function runNudges(): number {
  const cutoff = new Date(Date.now() - PROMPT_DELAY_MIN * 60_000).toISOString();
  const lookback = new Date(Date.now() - NUDGE_LOOKBACK_HOURS * 3_600_000).toISOString();
  const due = db
    .prepare(
      `SELECT e.id, e.title, e.start, e.end FROM events e
       LEFT JOIN ratings r ON r.event_id = e.id
       WHERE e.end <= ? AND e.end >= ? AND r.event_id IS NULL AND e.source != 'routine' AND e.prompt_dismissed = 0`
    )
    .all(cutoff, lookback) as (DueEvent & { start: string; end: string })[];

  const asked = db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?');
  let sent = 0;
  for (const event of due) {
    if (asked.get(`nudge-${event.id}`)) continue;
    // Texting and scrolling after it may still come in: wait (up to 2h) so the nudge can say
    // what we think instead of asking from scratch.
    if (worthWaiting(event)) continue;
    const est = estimateRating(event.id);
    const created = est
      ? notify('nudge', `How was "${event.title}"?`, estimateText(est), {
          eventId: event.id,
          dedupeKey: `nudge-${event.id}`,
          action: { type: 'estimate', eventId: event.id, batteryDelta: est.batteryDelta, stars: est.stars, cost: est.cost },
        })
      : notify('nudge', `How was "${event.title}"?`, 'Tap to rate it, or check in by voice. Takes 20 seconds.', {
          eventId: event.id,
          dedupeKey: `nudge-${event.id}`,
        });
    if (created) {
      sent += 1;
      console.log(`[nudge] How was "${event.title}"?`);
    }
  }
  return sent;
}

export function startPostEventPromptScheduler(): void {
  cron.schedule('* * * * *', () => {
    try {
      runNudges();
    } catch (err) {
      console.warn('[nudge] failed:', err instanceof Error ? err.message : err);
    }
  });
  console.log('[scheduler] post-event nudge cron started (every 1 min, 15 min after an event ends)');
}

// GET /api/pending-prompts — the UI's "unrated queue" reads this directly. Each comes with the
// app's guess when there's something to go on, so confirming is one tap.
export function getPendingPrompts(): (DueEvent & { estimate: RatingEstimate | null })[] {
  return findDuePrompts().map((e, i) => ({ ...e, estimate: i < 25 ? estimateRating(e.id) : null }));
}
