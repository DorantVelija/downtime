import { Router } from 'express';
import { loadDemo, clearDemo, demoState, resetToDemo } from '../demo/presentation.js';

export const demoRouter = Router();

// GET /api/demo — is presentation demo data loaded?
demoRouter.get('/', (_req, res) => {
  const s = demoState();
  res.json({ loaded: !!s, loadedAt: s?.loadedAt ?? null, friend: s?.friend ?? null, friendReal: !!s?.friendId, rain: s?.rain ?? false });
});

// POST /api/demo/load { friend?: WhatsApp chat name of a teammate (gets real messages), rain?: boolean }
demoRouter.post('/load', async (req, res) => {
  const body = (req.body ?? {}) as { friend?: string; rain?: boolean };
  try {
    res.json(await loadDemo({ friend: typeof body.friend === 'string' ? body.friend : undefined, rain: body.rain !== false }));
  } catch (err) {
    console.error('[demo] load failed:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/demo/reset { confirm: 'RESET', friend?, rain? } — backs up, wipes all app data and
// your own Google Calendar events, then loads the demo (see resetToDemo).
demoRouter.post('/reset', async (req, res) => {
  const body = (req.body ?? {}) as { confirm?: string; friend?: string; rain?: boolean };
  if (body.confirm !== 'RESET') return res.status(400).json({ error: "Send { confirm: 'RESET' } to wipe everything." });
  try {
    res.json(await resetToDemo({ friend: typeof body.friend === 'string' ? body.friend : undefined, rain: body.rain !== false }));
  } catch (err) {
    console.error('[demo] reset failed:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/demo/clear — removes exactly what /load added.
demoRouter.post('/clear', async (_req, res) => {
  try {
    res.json(await clearDemo());
  } catch (err) {
    console.error('[demo] clear failed:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
