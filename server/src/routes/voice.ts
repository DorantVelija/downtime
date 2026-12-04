import { Router } from 'express';

export const voiceRouter = Router();

// GET /api/voice/signed-url?eventTitle=...
// Mints a short-lived signed URL so the browser can open a mic session directly with
// ElevenLabs without ever seeing the API key.
voiceRouter.get('/signed-url', async (req, res) => {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  const agentId = process.env.ELEVENLABS_AGENT_ID;
  if (!apiKey || !agentId) {
    return res.status(503).json({ error: 'ElevenLabs not configured (missing ELEVENLABS_API_KEY/ELEVENLABS_AGENT_ID)' });
  }

  const response = await fetch(
    `https://api.elevenlabs.io/v1/convai/conversation/get_signed_url?agent_id=${encodeURIComponent(agentId)}`,
    { headers: { 'xi-api-key': apiKey } }
  );

  if (!response.ok) {
    const text = await response.text();
    return res.status(502).json({ error: `ElevenLabs error: ${text}` });
  }

  const data = (await response.json()) as { signed_url: string };
  res.json({ signedUrl: data.signed_url, eventTitle: req.query.eventTitle ?? null });
});

voiceRouter.get('/status', (_req, res) => {
  res.json({ configured: Boolean(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_AGENT_ID) });
});
