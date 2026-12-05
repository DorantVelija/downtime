import express, { Router } from 'express';
import { handleCommand } from '../assistant/commands.js';

export const voiceRouter = Router();

/** Mints a short-lived signed URL so the browser can open a mic session directly with
 * ElevenLabs without ever seeing the API key. */
async function signedUrlFor(agentId: string | undefined, res: import('express').Response, extra: Record<string, unknown> = {}) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey || !agentId) {
    return res.status(503).json({ error: 'ElevenLabs not configured (missing ELEVENLABS_API_KEY or agent id in server/.env)' });
  }

  try {
    const response = await fetch(
      `https://api.elevenlabs.io/v1/convai/conversation/get_signed_url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { 'xi-api-key': apiKey } }
    );
    if (!response.ok) {
      const text = await response.text();
      return res.status(502).json({ error: `ElevenLabs error: ${text}` });
    }
    const data = (await response.json()) as { signed_url: string };
    res.json({ signedUrl: data.signed_url, ...extra });
  } catch (err) {
    res.status(502).json({ error: `Could not reach ElevenLabs: ${err instanceof Error ? err.message : String(err)}` });
  }
}

// GET /api/voice/signed-url?eventTitle=... — post-event check-in agent
voiceRouter.get('/signed-url', (req, res) => signedUrlFor(process.env.ELEVENLABS_AGENT_ID, res, { eventTitle: req.query.eventTitle ?? null }));

// GET /api/voice/assistant-signed-url — the hands-free assistant agent (uses the app_command client tool)
voiceRouter.get('/assistant-signed-url', (_req, res) => signedUrlFor(process.env.ELEVENLABS_ASSISTANT_AGENT_ID, res));

voiceRouter.get('/status', (_req, res) => {
  const hasKey = Boolean(process.env.ELEVENLABS_API_KEY);
  res.json({
    configured: hasKey && Boolean(process.env.ELEVENLABS_AGENT_ID),
    assistantConfigured: hasKey && Boolean(process.env.ELEVENLABS_ASSISTANT_AGENT_ID),
  });
});

// POST /api/voice/command { text } — every voice command (browser speech, ElevenLabs tool
// call, or typed) ends up here: parse -> act -> short reply to speak back.
voiceRouter.post('/command', async (req, res) => {
  const { text } = req.body as { text?: string };
  try {
    res.json(await handleCommand(text ?? ''));
  } catch (err) {
    console.warn('[assistant] command failed:', err);
    res.status(500).json({ intent: 'error', changed: false, reply: 'Something went wrong doing that. Please try again.' });
  }
});

// POST /api/voice/siri?token=… — for an iPhone Shortcut ("Hey Siri, Downtime").
// Body: JSON { "text": "…" } or plain text. Answers with plain text, ready for "Speak Text".
// The answer ends with "?" when it's waiting for your yes/no; the Shortcut then listens
// once more and posts the answer back here.
voiceRouter.post('/siri', express.text({ type: 'text/*' }), async (req, res) => {
  const text = typeof req.body === 'string' ? req.body : ((req.body as { text?: string })?.text ?? '');
  try {
    const r = await handleCommand(text);
    res.type('text/plain').send(r.reply);
  } catch (err) {
    console.warn('[assistant] siri command failed:', err);
    res.type('text/plain').status(500).send('Something went wrong. Please try again.');
  }
});
