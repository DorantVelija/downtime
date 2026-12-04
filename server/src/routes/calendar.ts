import { Router } from 'express';
import {
  isGoogleConfigured,
  getAuthUrl,
  exchangeCodeForTokens,
  getConnectionInfo,
  disconnectGoogle,
} from '../calendar/googleClient.js';
import { syncGoogleCalendar } from '../calendar/sync.js';

export const calendarRouter = Router();

calendarRouter.get('/status', (_req, res) => {
  res.json({ configured: isGoogleConfigured(), ...getConnectionInfo() });
});

calendarRouter.get('/google/connect', (_req, res) => {
  if (!isGoogleConfigured()) {
    return res.status(503).send('Google Calendar not configured: set GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET in server/.env');
  }
  res.redirect(getAuthUrl());
});

calendarRouter.get('/google/callback', async (req, res) => {
  const code = req.query.code as string | undefined;
  if (!code) return res.status(400).send('Missing authorization code.');

  try {
    await exchangeCodeForTokens(code);
    const clientUrl = process.env.CLIENT_URL ?? 'http://localhost:5173';
    res.redirect(`${clientUrl}/?calendar=connected`);
  } catch (err) {
    res.status(500).send(`Failed to connect Google Calendar: ${err instanceof Error ? err.message : String(err)}`);
  }
});

calendarRouter.post('/sync', async (req, res) => {
  try {
    const from = req.body?.from ? new Date(req.body.from) : new Date(Date.now() - 30 * 86_400_000);
    const to = req.body?.to ? new Date(req.body.to) : new Date(Date.now() + 14 * 86_400_000);
    const result = await syncGoogleCalendar(from, to);
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

calendarRouter.post('/disconnect', (_req, res) => {
  disconnectGoogle();
  res.json({ ok: true });
});
