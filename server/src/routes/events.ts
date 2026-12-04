import { Router } from 'express';
import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { extractNewEventFromTranscript } from '../llm/labeler.js';
import { closestNameMatch } from '../util/fuzzyMatch.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { pushEventToGoogle, deleteEventFromGoogle } from '../calendar/sync.js';
import { materializeRoutines } from '../routines/materialize.js';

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

  // Auto recovery block: any event predicted above 40% cost gets a proposed 2h block.
  if (prediction.predictedCost > 40) {
    const exists = db.prepare('SELECT 1 FROM recovery_blocks WHERE after_event_id = ?').get(event.id);
    if (!exists) {
      const start = new Date(event.end);
      const end = new Date(start.getTime() + 2 * 3_600_000);
      db.prepare(
        `INSERT INTO recovery_blocks (after_event_id, start, end, status) VALUES (?, ?, ?, 'proposed')`
      ).run(event.id, start.toISOString(), end.toISOString());
    }
  }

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

  materializeRoutines(new Date(from), new Date(to));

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
  const row = db.prepare('SELECT calendar_id FROM events WHERE id = ?').get(req.params.id) as
    | { calendar_id: string | null }
    | undefined;
  if (!row) return res.status(404).json({ error: 'not found' });

  let googleDeleted = false;
  let googleError: string | undefined;
  if (row.calendar_id && isGoogleConnected()) {
    try {
      await deleteEventFromGoogle(row.calendar_id);
      googleDeleted = true;
    } catch (err) {
      googleError = err instanceof Error ? err.message : String(err);
    }
  }

  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  res.json({ ok: true, googleDeleted, googleError });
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

  const result = db
    .prepare(
      `INSERT INTO events (title, start, end, activity_type, group_size, is_work, source)
       VALUES (?, ?, ?, ?, ?, ?, 'manual')`
    )
    .run(title, start, end, activity_type ?? 'meeting', group_size ?? (person_ids?.length ?? 0) + 1, is_work ? 1 : 0);

  const eventId = Number(result.lastInsertRowid);
  for (const personId of person_ids ?? []) {
    db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)').run(eventId, personId);
  }

  let googleSync: { pushed: boolean; error?: string } = { pushed: false };
  if (isGoogleConnected()) {
    try {
      const googleEventId = await pushEventToGoogle({ title, start, end });
      db.prepare('UPDATE events SET calendar_id = ? WHERE id = ?').run(googleEventId, eventId);
      googleSync = { pushed: true };
    } catch (err) {
      googleSync = { pushed: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as EventRow;
  res.status(201).json({ ...attachPrediction(row), googleSync });
});
