import { Router } from 'express';
import { db } from '../db/client.js';
import { getPendingPrompts } from '../scheduler/postEventPrompts.js';
import { acceptBlock, declineBlock, resizeBlock, runAutopilot, getLastAutopilotResult, clearAutoBlocks, runAutopilotFresh } from '../autopilot/recovery.js';
import { getAutopilotSettings, saveAutopilotSettings, type AutopilotSettings } from '../autopilot/settings.js';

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

// POST /api/recovery-blocks/:id/respond { status } — manual override: 'declined' removes it
// (and the autopilot remembers not to add it back), 'accepted' keeps/restores it.
recoveryRouter.post('/recovery-blocks/:id/respond', async (req, res) => {
  const { status } = req.body as { status: 'accepted' | 'declined' };
  const id = Number(req.params.id);
  const ok = status === 'declined' ? await declineBlock(id) : await acceptBlock(id);
  if (!ok) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true });
});

// PATCH /api/recovery-blocks/:id { minutes } — manual override of the length.
recoveryRouter.patch('/recovery-blocks/:id', async (req, res) => {
  const { minutes } = req.body as { minutes: number };
  if (!Number.isFinite(minutes)) return res.status(400).json({ error: 'minutes required' });
  const block = await resizeBlock(Number(req.params.id), minutes);
  if (!block) return res.status(404).json({ error: 'not found' });
  res.json(block);
});

recoveryRouter.get('/autopilot', (_req, res) => {
  const protectedCount = db
    .prepare("SELECT COUNT(*) AS n FROM recovery_blocks WHERE status = 'accepted' AND end > ?")
    .get(new Date().toISOString()) as { n: number };
  res.json({ settings: getAutopilotSettings(), lastRun: getLastAutopilotResult(), upcomingBlocks: protectedCount.n });
});

recoveryRouter.put('/autopilot', async (req, res) => {
  const wasOn = getAutopilotSettings().enabled;
  const settings = saveAutopilotSettings(req.body as Partial<AutopilotSettings>);
  if (wasOn && !settings.enabled) {
    // Off: its own untouched blocks go (so turning it on visibly adds them back).
    const removed = await clearAutoBlocks();
    return res.json({ settings, lastRun: { enabled: false, created: 0, updated: 0, removed, ranAt: new Date().toISOString() } });
  }
  const lastRun = await runAutopilotFresh();
  res.json({ settings, lastRun });
});

recoveryRouter.post('/autopilot/run', async (_req, res) => {
  res.json(await runAutopilot());
});
