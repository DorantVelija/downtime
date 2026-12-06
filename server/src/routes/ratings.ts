import { Router } from 'express';
import { refreshAutoTraits } from '../people/traits.js';
import { db } from '../db/client.js';
import { recomputePersonScore, recomputeActivityBaseCost } from '../scoring/personScores.js';
import { extractEventInfo, extractFromVoiceTranscript } from '../llm/labeler.js';
import { kickAutopilot } from '../autopilot/recovery.js';
import { estimateRating } from '../learning/autoRating.js';

export const ratingsRouter = Router();

interface SubmitRatingBody {
  stars: number;
  batteryDelta: number;
  tags?: string[];
  description?: string;
  nextDayRecovery?: number;
  drainPersonIds?: number[];
  highlightPersonIds?: number[];
  source?: 'manual' | 'voice';
  /** You confirmed the app's estimate with one tap. */
  inferred?: boolean;
}

export function applyRating(eventId: number, body: SubmitRatingBody) {
  db.prepare(
    `INSERT INTO ratings (event_id, stars, battery_delta, tags, description, next_day_recovery, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(event_id) DO UPDATE SET
       stars = excluded.stars, battery_delta = excluded.battery_delta, tags = excluded.tags,
       description = excluded.description, next_day_recovery = excluded.next_day_recovery,
       source = excluded.source`
  ).run(
    eventId,
    body.stars,
    body.batteryDelta,
    JSON.stringify(body.tags ?? []),
    body.description ?? null,
    body.nextDayRecovery ?? null,
    body.source ?? 'manual'
  );
  db.prepare('UPDATE ratings SET inferred = ? WHERE event_id = ?').run(body.inferred ? 1 : 0, eventId);

  for (const personId of body.drainPersonIds ?? []) {
    db.prepare('UPDATE event_people SET flag = ? WHERE event_id = ? AND person_id = ?').run('drain', eventId, personId);
  }
  for (const personId of body.highlightPersonIds ?? []) {
    db.prepare('UPDATE event_people SET flag = ? WHERE event_id = ? AND person_id = ?').run(
      'highlight',
      eventId,
      personId
    );
  }

  const event = db.prepare('SELECT activity_type FROM events WHERE id = ?').get(eventId) as { activity_type: string };
  recomputeActivityBaseCost(event.activity_type);

  const attendees = db.prepare('SELECT person_id FROM event_people WHERE event_id = ?').all(eventId) as {
    person_id: number;
  }[];
  for (const { person_id } of attendees) {
    recomputePersonScore(person_id);
    refreshAutoTraits(person_id); // e.g. "draining" once plans with them keep costing extra
  }
}

// POST /api/events/:id/rating
ratingsRouter.post('/:id/rating', async (req, res) => {
  const eventId = Number(req.params.id);
  const body = req.body as SubmitRatingBody;

  if (body.description) {
    const extracted = await extractEventInfo(body.description);
    if (extracted.tags.length) body.tags = [...new Set([...(body.tags ?? []), ...extracted.tags])];
  }

  applyRating(eventId, body);
  kickAutopilot(); // a new rating updates learned costs, which can change which events need a buffer
  res.status(201).json({ ok: true });
});

// GET /api/events/:id/estimate — what we think it cost you (null if there's nothing to go on).
ratingsRouter.get('/:id/estimate', (req, res) => {
  res.json(estimateRating(Number(req.params.id)));
});

// POST /api/events/:id/voice-checkin — transcript already captured client-side via ElevenLabs
ratingsRouter.post('/:id/voice-checkin', async (req, res) => {
  const eventId = Number(req.params.id);
  const { transcript } = req.body as { transcript: string };

  const extracted = await extractFromVoiceTranscript(transcript);
  res.json({
    stars: extracted.stars,
    batteryDelta: extracted.batteryDelta,
    tags: extracted.tags,
    summary: extracted.summary,
  });
  // Note: this only returns a pre-filled draft; the actual rating is saved via the normal
  // POST /rating once the user confirms it in the UI.
});
