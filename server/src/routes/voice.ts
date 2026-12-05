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
    transcribe: hasKey,
    speak: hasKey,
  });
});

// GET /api/voice/speak?text=... — the assistant's spoken replies, in an ElevenLabs voice
// instead of the device's robotic one. MP3 out, streamed as it's made. Recent phrases are
// kept in memory so "Good morning…" said twice is only paid for once. Pick another voice
// or model with ELEVENLABS_VOICE_ID / ELEVENLABS_TTS_MODEL in server/.env.
const DEFAULT_VOICE = 'EXAVITQu4vr4xnSDxMaL'; // "Sarah": calm, warm
const DEFAULT_TTS_MODEL = 'eleven_flash_v2_5'; // fast enough to feel like a reply
const spoken = new Map<string, Buffer>();

voiceRouter.get('/speak', async (req, res) => {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Spoken replies need ELEVENLABS_API_KEY in server/.env.' });
  const text = String(req.query.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 800);
  if (!text) return res.status(400).json({ error: 'text required' });

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'no-store');
  const cached = spoken.get(text);
  if (cached) return res.end(cached);

  const voice = process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE;
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=mp3_44100_64`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: process.env.ELEVENLABS_TTS_MODEL || DEFAULT_TTS_MODEL,
        voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      }),
    });
    if (!r.ok || !r.body) {
      const detail = await r.text().catch(() => '');
      res.removeHeader('Content-Type');
      return res.status(502).json({ error: `ElevenLabs text-to-speech failed (${r.status}): ${detail.slice(0, 200)}` });
    }
    const chunks: Buffer[] = [];
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      const b = Buffer.from(chunk);
      chunks.push(b);
      res.write(b);
    }
    res.end();
    spoken.set(text, Buffer.concat(chunks));
    if (spoken.size > 40) spoken.delete(spoken.keys().next().value as string);
  } catch (err) {
    if (res.headersSent) return res.end(); // the audio had started: just stop it
    res.removeHeader('Content-Type');
    res.status(502).json({ error: `Could not reach ElevenLabs: ${err instanceof Error ? err.message : String(err)}` });
  }
});

// POST /api/voice/transcribe { audio: base64, mimeType } — the phone app's mic. Expo Go has
// no speech recognition of its own, so a short recording comes here and goes to ElevenLabs
// speech-to-text with the server's key (the phone never sees the key). Nothing is stored.
voiceRouter.post('/transcribe', async (req, res) => {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Voice typing needs ELEVENLABS_API_KEY in server/.env.' });
  const { audio, mimeType } = req.body as { audio?: string; mimeType?: string };
  if (!audio || audio.length > 6_000_000) return res.status(400).json({ error: 'No audio, or longer than about a minute.' });
  try {
    const type = mimeType && /^audio\/[\w.+-]+$/.test(mimeType) ? mimeType : 'audio/mp4';
    const form = new FormData();
    form.append('model_id', 'scribe_v2');
    form.append('file', new Blob([Buffer.from(audio, 'base64')], { type }), `speech.${type === 'audio/mp4' || type === 'audio/m4a' ? 'm4a' : type.split('/')[1]}`);
    const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': apiKey }, body: form });
    if (!r.ok) return res.status(502).json({ error: `ElevenLabs: ${(await r.text()).slice(0, 200)}` });
    const data = (await r.json()) as { text?: string; transcripts?: { text?: string }[] };
    const text = (data.text ?? data.transcripts?.map((t) => t.text ?? '').join(' ') ?? '').replace(/\([^)]*\)/g, '').trim();
    res.json({ text });
  } catch (err) {
    res.status(502).json({ error: `Could not reach ElevenLabs: ${err instanceof Error ? err.message : String(err)}` });
  }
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
