import { Router } from 'express';
import { db } from './db/client.js';

export type NotificationKind = 'nudge' | 'autopilot' | 'briefing' | 'suggestion' | 'checkin';

/** What a notification's button does in the app. */
export type NotificationAction =
  | { type: 'fix_week' }
  /** A parked plan fits again; `messages`: what each person on it would get. */
  | { type: 'restore'; parkedId: number; date: string; start?: string; messages?: { name: string; text: string }[] }
  /** "We think this one cost you about 30%. Right?" — Yes saves it as the rating. */
  | { type: 'estimate'; eventId: number; batteryDelta: number; stars: number; cost: number }
  | { type: 'energy' }
  | { type: 'undo'; eventId: number; start: string; end: string }
  /** A plan with someone changed: the message to let them know (WhatsApp Web wasn't open). */
  | { type: 'tell'; personName: string; chatName: string; draft: string; /** Waiting in the outbox for WhatsApp Web. */ queued?: number }
  | {
      type: 'invite';
      personName: string;
      draft: string;
      /** The WhatsApp chat's title, its time, and when they asked (newer notifications only). */
      chatName?: string;
      /** You're free: the draft says yes, and the plan goes in the calendar. */
      free?: boolean;
      /** They said yes to your time and it's already in the calendar: the draft just confirms. */
      added?: boolean;
      start?: string;
      end?: string;
      sentAt?: string;
    };

/** Records something the app did or wants from the user. With a dedupe key, the same
 * notification is never stored twice (e.g. one nudge per event, even across restarts).
 * Returns true if a new notification was created. */
export function notify(
  kind: NotificationKind,
  title: string,
  body: string | null = null,
  opts: { eventId?: number | null; dedupeKey?: string; action?: NotificationAction } = {}
): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO notifications (kind, event_id, title, body, dedupe_key, action)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(kind, opts.eventId ?? null, title, body, opts.dedupeKey ?? null, opts.action ? JSON.stringify(opts.action) : null);
  return result.changes > 0;
}

export const notificationsRouter = Router();

// POST /api/notifications/briefing — show today's briefing now (same text as the 08:00 one)
notificationsRouter.post('/briefing', async (_req, res) => {
  const { buildBriefing } = await import('./assistant/planner.js');
  const b = buildBriefing('morning');
  notify('briefing', b.title, b.body);
  res.json(b);
});

// GET /api/notifications?after=<id> — the client polls this and shows new ones as toasts /
// browser notifications. Without `after`, returns the latest 30 (activity feed).
notificationsRouter.get('/', (req, res) => {
  const after = req.query.after !== undefined ? Number(req.query.after) : null;
  const rows =
    after !== null && !Number.isNaN(after)
      ? db.prepare('SELECT * FROM notifications WHERE id > ? ORDER BY id ASC LIMIT 50').all(after)
      : db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 30').all();
  res.json(rows);
});
