import { Router } from 'express';
import { db } from '../db/client.js';
import { planFixes, applyFix, listParked, restorePreview, restoreParked, undoFix, autoFixWeek, type FixAction } from '../assistant/fixWeek.js';
import { chargerIdeas, suggestChargers, suggestRestores } from '../assistant/chargers.js';
import { learnRecoveryMethods, bestMethod, globalRate, userMethods, methodLabel } from '../learning/recoveryMethods.js';
import { weatherCity } from '../learning/weather.js';
import { explainDay } from '../assistant/planner.js';

export const planRouter = Router();

// GET /api/plan/fix-week — proposals with day-by-day impact. Read-only: nothing changes.
planRouter.get('/fix-week', (_req, res) => res.json(planFixes()));

// POST /api/plan/fix-week — what the Fix my week sheet calls: first the safe changes are made
// (if "Fix overbooked days for me" is on; each one also leaves a notification with Undo),
// then what's left is returned as one-tap proposals.
planRouter.post('/fix-week', async (_req, res) => {
  const done = await autoFixWeek().catch(() => []);
  res.json({ ...planFixes(), done });
});

// POST /api/plan/apply { eventId, action, newStart?, newEnd? } — the user said yes to one proposal.
planRouter.post('/apply', async (req, res) => {
  const body = req.body as { eventId: number; action: FixAction; newStart?: string; newEnd?: string };
  res.json(await applyFix(body));
});

// GET /api/plan/day/:date — why a day's battery ends where it does.
planRouter.get('/day/:date', (req, res) => {
  const d = explainDay(req.params.date);
  if (!d) return res.status(404).json({ error: 'date not in the 7-day forecast' });
  res.json(d);
});

planRouter.get('/parked', (_req, res) => {
  res.json(listParked().map((p) => ({ ...p, suggestion: restorePreview(p) })));
});

// POST /api/plan/parked/:id/restore { date?, tell? } — tell: also message the people on it.
planRouter.post('/parked/:id/restore', async (req, res) => {
  const { date, tell } = (req.body ?? {}) as { date?: string; tell?: boolean };
  res.json(await restoreParked(Number(req.params.id), date, { tell: Boolean(tell) }));
});

// GET /api/plan/chargers — people who energize you, not seen in weeks, with a green evening.
planRouter.get('/chargers', (_req, res) => res.json(chargerIdeas(3, { includeRecent: true })));

// POST /api/plan/good-time — leave today's "see someone / bring a plan back" suggestions now
// (they also come by themselves at 10:00).
planRouter.post('/good-time', (_req, res) => res.json({ chargers: suggestChargers(1), restores: suggestRestores(1) }));

// GET /api/plan/recharge — what the app has learned about how you recharge.
planRouter.get('/recharge', (_req, res) => {
  res.json({
    globalRate: globalRate(),
    yours: userMethods().map((m) => ({ method: m, label: methodLabel(m) })),
    learned: learnRecoveryMethods(true),
    best: bestMethod(),
    weatherCity: weatherCity(),
  });
});

planRouter.delete('/parked/:id', (req, res) => {
  db.prepare('DELETE FROM parked_plans WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// POST /api/plan/undo { eventId, start, end } — reverse an automatic change.
planRouter.post('/undo', async (req, res) => {
  const { eventId, start, end } = req.body as { eventId?: number; start?: string; end?: string };
  if (!eventId || !start || !end) return res.status(400).json({ ok: false, message: 'eventId, start and end required' });
  res.json(await undoFix(Number(eventId), start, end));
});

// POST /api/plan/auto-fix — run the automatic safe fixes now (also runs on its own).
planRouter.post('/auto-fix', async (_req, res) => {
  const done = await autoFixWeek();
  res.json({ done: done.map((d) => d.message), plan: planFixes() });
});
