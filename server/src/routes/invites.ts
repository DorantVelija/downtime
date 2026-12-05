import { Router } from 'express';
import { checkInviteAndNotify, acceptInvite } from '../assistant/invites.js';

export const invitesRouter = Router();

// POST /api/invites/check { personName, text, sentAt?, key? } — from the WhatsApp extension.
invitesRouter.post('/check', (req, res) => {
  const { personName, text, sentAt, key } = req.body as { personName?: string; text?: string; sentAt?: string; key?: string };
  if (!personName || !text) return res.status(400).json({ error: 'personName and text required' });
  res.json(checkInviteAndNotify(String(personName).slice(0, 80), String(text).slice(0, 400), sentAt, key ? String(key).slice(0, 120) : undefined));
});

// POST /api/invites/accept { personName, start, end, title? } — "Go anyway".
invitesRouter.post('/accept', async (req, res) => {
  const { personName, start, end, title } = req.body as { personName?: string; start?: string; end?: string; title?: string };
  if (!personName || !start || !end) return res.status(400).json({ error: 'personName, start and end required' });
  res.json(await acceptInvite(personName, start, end, title));
});
