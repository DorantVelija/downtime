import { Router } from 'express';
import { db } from '../db/client.js';
import { computeWeek } from '../scoring/forecast.js';
import {
  isGoogleConfigured,
  getAuthUrl,
  exchangeCodeForTokens,
  getConnectionInfo,
  disconnectGoogle,
  CalendarAccessNotGranted,
} from '../calendar/googleClient.js';
import { syncGoogleCalendar } from '../calendar/sync.js';
import { runAutopilot } from '../autopilot/recovery.js';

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
  const page = (title: string, body: string) =>
    `<!doctype html><meta charset="utf-8"><title>Downtime</title><div style="font:16px system-ui;max-width:560px;margin:60px auto;line-height:1.5">` +
    `<h2>${title}</h2>${body}<p><a href="/api/calendar/google/connect">Try again</a> &nbsp;·&nbsp; <a href="${process.env.CLIENT_URL ?? 'http://localhost:5173'}">Back to Downtime</a></p></div>`;
  if (req.query.error) {
    // Google said no before giving us anything: nothing was changed here.
    return res.status(403).send(
      page(
        'Google didn’t let this account in',
        `<p>Google’s answer: <code>${String(req.query.error).replace(/[<>&"]/g, '')}</code>. Your data and the old connection are unchanged.</p>` +
          `<p><b>Most likely:</b> the Google Cloud app is in <i>Testing</i> mode and this account isn’t a test user. In Google Cloud Console → ` +
          `<i>Google Auth Platform → Audience</i> (or <i>APIs &amp; Services → OAuth consent screen</i>) → <b>Test users → Add users</b>, add this Gmail address, save, then try again.</p>` +
          `<p>Or you pressed Cancel on Google’s screen.</p>`
      )
    );
  }
  if (!code) return res.status(400).send(page('Sign-in didn’t finish', '<p>Google sent no authorization code.</p>'));

  try {
    // The account you used last time (kept after Disconnect too).
    const prev = (db.prepare("SELECT value FROM app_settings WHERE key = 'account_email'").get() as { value: string } | undefined)?.value ?? null;
    const email = await exchangeCodeForTokens(code);
    if (email && email !== prev) {
      // A different (or first) account: fresh start with the survey, then the demo on top.
      const { startNewAccount } = await import('../demo/presentation.js');
      const backup = await startNewAccount();
      console.log(`[account] new account ${email}: started fresh (backup: ${backup})`);
    }
    if (email) db.prepare("INSERT INTO app_settings (key, value) VALUES ('account_email', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(email);
    // First sign-in: pull the calendar and protect recovery time right away, in the background.
    syncGoogleCalendar(new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() + 14 * 86_400_000))
      .then(() => runAutopilot())
      .catch((err) => console.warn('[calendar] initial sync failed:', err instanceof Error ? err.message : err));
    const clientUrl = process.env.CLIENT_URL ?? 'http://localhost:5173';
    res.redirect(`${clientUrl}/?calendar=connected`);
  } catch (err) {
    if (err instanceof CalendarAccessNotGranted) {
      return res.status(403).send(
        page(
          'Calendar access wasn’t ticked',
          '<p>Google’s screen has a checkbox for <b>“See, edit, share and permanently delete … events”</b> (or “Select all”). It was left unticked, so Downtime ' +
            'couldn’t read or add events (“insufficient permission”). Nothing was changed. Press Try again and tick it.</p>'
        )
      );
    }
    res.status(500).send(page('Couldn’t connect Google Calendar', `<p>${(err instanceof Error ? err.message : String(err)).replace(/[<>&]/g, '')}</p>`));
  }
});

calendarRouter.post('/sync', async (req, res) => {
  try {
    const from = req.body?.from ? new Date(req.body.from) : new Date(Date.now() - 30 * 86_400_000);
    const to = req.body?.to ? new Date(req.body.to) : new Date(Date.now() + 14 * 86_400_000);
    const result = await syncGoogleCalendar(from, to);
    const autopilot = await runAutopilot();
    const { autoFixWeek } = await import('../assistant/fixWeek.js');
    const fixed = (await autoFixWeek().catch(() => [])).map((d) => d.message);
    res.json({ ...result, autopilot, fixed });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

calendarRouter.post('/disconnect', async (_req, res) => {
  // Demo plans come off this account's Google Calendar first: after this the app can't reach
  // it any more, so they'd be left behind there (e.g. when switching to another account).
  const { clearDemoBeforeDisconnect } = await import('../demo/presentation.js');
  await clearDemoBeforeDisconnect().catch((err) => console.warn('[demo] clear before disconnect failed:', err instanceof Error ? err.message : err));
  disconnectGoogle();
  res.json({ ok: true });
});

// GET /api/calendar/costs — predicted drain per Google event id, for the Calendar extension's
// badges. Recharge blocks are included so the panel can mark them too.
calendarRouter.get('/costs', (_req, res) => {
  const { events, simEvents } = computeWeek();
  const costs: Record<string, { cost: number; title: string }> = {};
  events.forEach((e, i) => {
    const row = db.prepare('SELECT calendar_id FROM events WHERE id = ?').get(e.id) as { calendar_id: string | null } | undefined;
    if (row?.calendar_id) costs[row.calendar_id] = { cost: Math.round(simEvents[i].predictedCost), title: e.title };
  });
  const blocks = db
    .prepare("SELECT google_event_id FROM recovery_blocks WHERE status = 'accepted' AND google_event_id IS NOT NULL")
    .all() as { google_event_id: string }[];
  res.json({ costs, blocks: blocks.map((b) => b.google_event_id) });
});
