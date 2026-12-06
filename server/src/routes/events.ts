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
import { findOverlap, nextFreeSlot } from '../events/overlap.js';
import { peopleOf, fromChats, tellPeople } from '../assistant/tellPeople.js';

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
  // `fromChats`: someone from your WhatsApp chats, who gets a message if you delete the plan.
  const chatIds = new Set(fromChats(attendeeIds.length ? peopleOf(event.id) : []).map((p) => p.id));
  const attendees = attendeeIds.length
    ? (db
        .prepare(`SELECT id, display_name FROM people WHERE id IN (${attendeeIds.map(() => '?').join(',')})`)
        .all(...attendeeIds) as { id: number; display_name: string }[]).map((p) => ({ ...p, fromChats: chatIds.has(p.id) }))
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
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id) as
    | (EventRow & { calendar_id: string | null; routine_id: number | null })
    | undefined;
  if (!row) return res.status(404).json({ error: 'not found' });
  // People from your chats on a plan that hasn't happened yet hear that it's off, right away
  // (read now: deleting the event removes who was on it).
  const tell = new Date(row.start) > new Date() ? fromChats(peopleOf(row.id)) : [];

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
  const told = tellPeople(row, tell, { kind: 'cancel' }).trim();
  res.json({ ok: true, googleDeleted, googleError, told: told || undefined });
});

// POST /api/events/:id/cancel — "Cancel plan" on a plan that hasn't happened yet: it comes off
// your calendar (and Google) but isn't lost: it's kept under Parked plans to bring back later.
// People on it from your chats get a WhatsApp message that it's cancelled, right away. A
// routine's day ("this Monday's lecture") is just skipped.
eventsRouter.post('/:id/cancel', async (req, res) => {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id) as
    | (EventRow & { calendar_id: string | null; routine_id: number | null; demo?: number })
    | undefined;
  if (!row) return res.status(404).json({ error: 'not found' });
  if (new Date(row.end) <= new Date()) return res.status(400).json({ error: 'That already happened. Delete it from the Log instead.' });
  const tell = new Date(row.start) > new Date() ? fromChats(peopleOf(row.id)) : [];

  if (row.routine_id) {
    skipOccurrence(row.id);
    if (isGoogleConnected()) await deleteBlocksOnGoogleForEvent(row.id);
    db.prepare('DELETE FROM events WHERE id = ?').run(row.id);
    kickAutopilot();
    return res.json({ ok: true, message: `Cancelled ${row.title} on ${new Date(row.start).toLocaleDateString(undefined, { weekday: 'long' })}.` });
  }

  const { parkEvent } = await import('../assistant/fixWeek.js');
  const parkedId = await parkEvent(row, 'You cancelled it');
  if (row.demo) db.prepare('UPDATE parked_plans SET demo = 1 WHERE id = ?').run(parkedId);
  kickAutopilot();
  const told = tellPeople(row, tell, { kind: 'cancel' }).trim();
  res.json({
    ok: true,
    told: told || undefined,
    message: `Cancelled ${row.title}.${told ? ` ${told}` : ''} It's under Parked plans if you want it back.`,
  });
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
  const { title, start, end, activity_type, group_size, is_work, person_ids, allow_overlap } = req.body as {
    title: string;
    start: string;
    end: string;
    activity_type?: string;
    group_size?: number;
    is_work?: boolean;
    person_ids?: number[];
    /** You saw the clash and want it anyway. */
    allow_overlap?: boolean;
  };

  if (!title || !start || !end) return res.status(400).json({ error: 'title, start and end are required' });
  // Plans don't go on top of each other: answer with what's in the way and the nearest free
  // time, and the form asks you (Move it / Add anyway).
  const clash = allow_overlap ? null : findOverlap(start, end);
  if (clash) return res.status(409).json({ error: 'overlap', clash, suggestion: nextFreeSlot(start, end) });
  const { row, googleSync } = await createEventRecord({ title, start, end, activity_type, group_size, is_work, person_ids });
  const payload = { ...attachPrediction(row), googleSync };
  await runAutopilot(); // so the response already reflects any buffer the autopilot adds
  res.status(201).json(payload);
});
