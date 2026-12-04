import cron from 'node-cron';
import { db } from '../db/client.js';

const PROMPT_DELAY_MIN = 15;
const sentPromptEventIds = new Set<number>();

interface DueEvent {
  id: number;
  title: string;
}

/** The real automation: every minute, finds events that ended >= 15 minutes ago with no
 * rating yet and "nudges" (logged here; a real build would push/Telegram/email this). */
function findDuePrompts(): DueEvent[] {
  const cutoff = new Date(Date.now() - PROMPT_DELAY_MIN * 60_000).toISOString();
  return db
    .prepare(
      `SELECT e.id, e.title FROM events e
       LEFT JOIN ratings r ON r.event_id = e.id
       WHERE e.end <= ? AND r.event_id IS NULL`
    )
    .all(cutoff) as DueEvent[];
}

export function startPostEventPromptScheduler(): void {
  cron.schedule('* * * * *', () => {
    const due = findDuePrompts();
    for (const event of due) {
      if (sentPromptEventIds.has(event.id)) continue;
      sentPromptEventIds.add(event.id);
      console.log(`[nudge] How was "${event.title}"? (15 min after it ended)`);
    }
  });
  console.log('[scheduler] post-event prompt cron started (every 1 min, 15 min delay threshold)');
}

// GET /api/prompts/pending — the UI's "unrated queue" reads this directly (no cron needed
// to see the list; the cron only drives the push-style nudge side-effect above).
export function getPendingPrompts(): DueEvent[] {
  return findDuePrompts();
}
