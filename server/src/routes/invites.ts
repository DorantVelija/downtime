import { Router } from 'express';
import { isLocal } from '../lanGuard.js';
import { checkInviteAndNotify, acceptInvite, queueWhatsAppReply, takeOutbox, finishOutbox, whatsappWebLive, cancelOutbox } from '../assistant/invites.js';

export const invitesRouter = Router();

// POST /api/invites/check { personName, text, sentAt?, key? } or { personName, messages: [{ text, sentAt }], key? }
// — from the WhatsApp extension: the newest unanswered messages from them, oldest first.
invitesRouter.post('/check', async (req, res) => {
  const { personName, text, sentAt, messages, key, replyTo } = req.body as {
    personName?: string;
    text?: string;
    sentAt?: string;
    messages?: { text?: string; sentAt?: string }[];
    key?: string;
    /** Your last message in the chat, when theirs answer it ("Could we do Saturday instead?"). */
    replyTo?: string;
  };
  const list = (Array.isArray(messages) ? messages : [{ text, sentAt }])
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .slice(-5)
    .map((m) => ({ text: String(m.text).slice(0, 400), sentAt: typeof m.sentAt === 'string' ? m.sentAt : undefined }));
  if (!personName || !list.length) return res.status(400).json({ error: 'personName and text (or messages) required' });
  res.json(
    await checkInviteAndNotify(
      String(personName).slice(0, 80),
      list,
      key ? String(key).slice(0, 160) : undefined,
      typeof replyTo === 'string' && replyTo.trim() ? replyTo.slice(0, 400) : undefined
    )
  );
});

// POST /api/invites/accept { personName, start, end, title? } — "Go anyway".
invitesRouter.post('/accept', async (req, res) => {
  const { personName, start, end, title } = req.body as { personName?: string; start?: string; end?: string; title?: string };
  if (!personName || !start || !end) return res.status(400).json({ error: 'personName, start and end required' });
  res.json(await acceptInvite(personName, start, end, title));
});

// POST /api/invites/send { chatName, text, since? } — "Send on WhatsApp" from the phone / web
// app. Queued for the extension, which sends it from WhatsApp Web on this computer.
invitesRouter.post('/send', (req, res) => {
  const { chatName, text, since } = req.body as { chatName?: string; text?: string; since?: string };
  if (!chatName || !text || !String(text).trim()) return res.status(400).json({ error: 'chatName and text required' });
  res.json(queueWhatsAppReply(String(chatName).slice(0, 80), String(text).trim().slice(0, 1000), since));
});

// GET /api/invites/whatsapp — is WhatsApp Web open with the extension right now?
invitesRouter.get('/whatsapp', (_req, res) => res.json({ live: whatsappWebLive() }));

// GET /api/invites/outbox — the extension's poll (only from this computer: the extension).
invitesRouter.get('/outbox', (req, res) => {
  if (!isLocal(req)) return res.status(403).json({ error: 'Only the extension on this computer sends replies.' });
  res.json(takeOutbox());
});

// DELETE /api/invites/outbox/:id — "Don't send" / "Copy instead" on a message still waiting
// for WhatsApp Web (from the phone too).
invitesRouter.delete('/outbox/:id', (req, res) => res.json({ ok: cancelOutbox(Number(req.params.id)) }));

// POST /api/invites/outbox/:id { status: 'sent' | 'skipped' | 'failed', message? }
invitesRouter.post('/outbox/:id', (req, res) => {
  if (!isLocal(req)) return res.status(403).json({ error: 'Only the extension on this computer sends replies.' });
  const { status, message } = req.body as { status?: string; message?: string };
  if (status !== 'sent' && status !== 'skipped' && status !== 'failed') return res.status(400).json({ error: 'status must be sent, skipped or failed' });
  res.json({ ok: finishOutbox(Number(req.params.id), status, message ? String(message).slice(0, 300) : undefined) });
});
