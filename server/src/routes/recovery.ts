import { Router } from 'express';
import { db } from '../db/client.js';
import { getPendingPrompts } from '../scheduler/postEventPrompts.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { pushEventToGoogle, deleteEventFromGoogle } from '../calendar/sync.js';

export const recoveryRouter = Router();

recoveryRouter.get('/pending-prompts', (_req, res) => {
  res.json(getPendingPrompts());
});

recoveryRouter.get('/recovery-blocks', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT rb.*, e.title AS after_title FROM recovery_blocks rb
       JOIN events e ON e.id = rb.after_event_id
       WHERE rb.status != 'declined' ORDER BY rb.start ASC`
    )
    .all();
  res.json(rows);
});

recoveryRouter.post('/recovery-blocks/:id/respond', async (req, res) => {
  const { status } = req.body as { status: 'accepted' | 'declined' };

  const block = db
    .prepare(
      `SELECT rb.start, rb.end, rb.google_event_id, e.title AS after_title
       FROM recovery_blocks rb JOIN events e ON e.id = rb.after_event_id WHERE rb.id = ?`
    )
    .get(req.params.id) as { start: string; end: string; google_event_id: string | null; after_title: string } | undefined;
  if (!block) return res.status(404).json({ error: 'not found' });

  let googleError: string | undefined;

  if (status === 'accepted' && !block.google_event_id && isGoogleConnected()) {
    try {
      const googleEventId = await pushEventToGoogle({
        title: '🔋 Buffer / me time',
        start: block.start,
        end: block.end,
        description: `Recovery time added automatically by Social Battery Calendar after "${block.after_title}".`,
        visibility: 'private',
      });
      db.prepare('UPDATE recovery_blocks SET google_event_id = ? WHERE id = ?').run(googleEventId, req.params.id);
    } catch (err) {
      googleError = err instanceof Error ? err.message : String(err);
    }
  }

  if (status === 'declined' && block.google_event_id && isGoogleConnected()) {
    try {
      await deleteEventFromGoogle(block.google_event_id);
    } catch (err) {
      googleError = err instanceof Error ? err.message : String(err);
    }
  }

  db.prepare('UPDATE recovery_blocks SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ ok: true, googleError });
});
