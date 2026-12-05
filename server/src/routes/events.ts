import { Router } from 'express';
import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { extractNewEventFromTranscript } from '../llm/labeler.js';
import { closestNameMatch } from '../util/fuzzyMatch.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { deleteEventFromGoogle, deleteBlocksOnGoogleForEvent } from '../calendar/sync.js';
import { kickAutopilot, runAutopilot } from '../autopilot/recovery.js';
import { materializeRoutines, skipOccurrence } from '../routines/materialize.js';
import { createEventRecord } from '../events/create.js';

export const eventsRouter = Router();

interface RatingRow {
  stars: number;
  battery_delta: number;
  tags: string;
  description: string | null;
}

interface EventWithPrediction extends EventRow {
  attendees: { id: number; display_name: string }[];
  prediction: { predictedCost: number; pDrained: number; confidence: number; explanation: string };
  rated: boolean;
  rating: { stars: number; batteryDelta: number; tags: string[]; description: string | null } | null;
}

function attachPrediction(event: EventRow): EventWithPrediction {
  const attendeeIds = getAttendeeIds(event.id);
  const attendees = attendeeIds.length
    ? (db
        .prepare(`SELECT id, display_name FROM people WHERE id IN (${attendeeIds.map(() => '?').join(',')})`)
        .all(...attendeeIds) as { id: number; display_name: string }[])
    : [];
  const prediction = predictEventCost(event, attendeeIds);
  const ratingRow = db.prepare('SELECT stars, battery_delta, tags, description FROM ratings WHERE event_id = ?').get(
    event.id
  ) as RatingRow | undefined;
  const rated = Boolean(ratingRow);
  const rating = ratingRow
    ? {
        stars: ratingRow.stars,
        batteryDelta: ratingRow.battery_delta,
        tags: JSON.parse(ratingRow.tags) as string[],
        description: ratingRow.description,
      }
    : null;

  db.prepare(
    `INSERT INTO predictions (event_id, predicted_cost, p_drained, confidence, explanation, created_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(event_id) DO UPDATE SET
       predicted_cost = excluded.predicted_cost, p_drained = excluded.p_drained,
       confidence = excluded.confidence, explanation = excluded.explanation, created_at = excluded.created_at`
  ).run(event.id, prediction.predictedCost, prediction.pDrained, prediction.confidence, prediction.explanation);

  // Recovery blocks are no longer proposed here (a GET with side effects); the autopilot
  // (autopilot/recovery.ts) creates, moves and removes them on its own.

  return { ...event, attendees, prediction, rated, rating };
}

// GET /api/events?from=iso&to=iso
eventsRouter.get('/', (req, res) => {
  // Default "from" is the start of today, not the exact current instant — otherwise an
  // event you just added (or anything earlier today) drops out of the default "this week"
  // view the moment its start time ticks into the past, even by seconds.
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const from = (req.query.from as string) ?? todayStart.toISOString();
  const to =
    (req.query.to as string) ?? new Date(Date.now() + 7 * 86_400_000).toISOString();

  // Only fill in routines from today on: past occurrences already exist from when they were
  // upcoming, and backfilling history is what used to flood the Log's unrated queue.
  const todayStartMat = new Date();
  todayStartMat.setHours(0, 0, 0, 0);
  if (new Date(to) > todayStartMat) materializeRoutines(new Date(Math.max(new Date(from).getTime(), todayStartMat.getTime())), new Date(to));

  const rows = db
    .prepare('SELECT * FROM events WHERE start >= ? AND start <= ? ORDER BY start ASC')
    .all(from, to) as EventRow[];

  res.json(rows.map(attachPrediction));
});

eventsRouter.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id) as EventRow | undefined;
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(attachPrediction(row));
});

// DELETE /api/events/:id — also removes it from Google Calendar if it was ever pushed/pulled there.
eventsRouter.delete('/:id', async (req, res) => {
  const row = db.prepare('SELECT calendar_id, routine_id FROM events WHERE id = ?').get(req.params.id) as
    | { calendar_id: string | null; routine_id: number | null }
    | undefined;
  if (!row) return res.status(404).json({ error: 'not found' });

  // A routine occurrence ("this Monday's lecture") stays deleted instead of being re-created.
  if (row.routine_id) skipOccurrence(Number(req.params.id));

  let googleDeleted = false;
  let googleError: string | undefined;
  if (row.calendar_id && !row.routine_id && isGoogleConnected()) {
    try {
      await deleteEventFromGoogle(row.calendar_id);
      googleDeleted = true;
    } catch (err) {
      googleError = err instanceof Error ? err.message : String(err);
    }
  }

  if (isGoogleConnected()) await deleteBlocksOnGoogleForEvent(Number(req.params.id));
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  kickAutopilot();
  res.json({ ok: true, googleDeleted, googleError });
});

// POST /api/events/:id/dismiss-prompt — "don't ask me about this one" (Log's Skip button)
eventsRouter.post('/:id/dismiss-prompt', (req, res) => {
  db.prepare('UPDATE events SET prompt_dismissed = 1 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// POST /api/events/dismiss-all-prompts — clears the whole unrated queue
eventsRouter.post('/dismiss-all-prompts', (_req, res) => {
  const result = db
    .prepare(
      `UPDATE events SET prompt_dismissed = 1
       WHERE end <= ? AND id NOT IN (SELECT event_id FROM ratings)`
    )
    .run(new Date().toISOString());
  res.json({ ok: true, dismissed: result.changes });
});

// POST /api/events/voice-draft — "speak to add": transcript in, an editable draft out.
// Never writes anything; the client always confirms via POST /api/events afterward.
eventsRouter.post('/voice-draft', async (req, res) => {
  const { transcript } = req.body as { transcript: string };
  const extracted = await extractNewEventFromTranscript(transcript);

  const people = db.prepare('SELECT id, display_name FROM people').all() as { id: number; display_name: string }[];
  const matchedPeople = extracted.peopleMentioned.map((spokenName) => {
    const match = closestNameMatch(spokenName, people);
    return { spokenName, personId: match?.id ?? null, displayName: match?.display_name ?? null };
  });

  res.json({ ...extracted, matchedPeople });
});

// POST /api/events  — add an unplanned event manually
eventsRouter.post('/', async (req, res) => {
  const { title, start, end, activity_type, group_size, is_work, person_ids } = req.body as {
    title: string;
    start: string;
    end: string;
    activity_type?: string;
    group_size?: number;
    is_work?: boolean;
    person_ids?: number[];
  };

  if (!title || !start || !end) return res.status(400).json({ error: 'title, start and end are required' });
  const { row, googleSync } = await createEventRecord({ title, start, end, activity_type, group_size, is_work, person_ids });
  const payload = { ...attachPrediction(row), googleSync };
  await runAutopilot(); // so the response already reflects any buffer the autopilot adds
  res.status(201).json(payload);
});
