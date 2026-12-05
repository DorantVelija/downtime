import { Router } from 'express';
import { db } from '../db/client.js';
import { ALL_TRAITS, TRAITS, latestStats, refreshAutoTraits, setTrait, traitsOf, type Trait } from '../people/traits.js';
import { predictEventCost, type EventRow } from '../scoring/costModel.js';
import { currentBlurb } from '../llm/labeler.js';

// One shared yardstick for every number on the People page: a 2-hour meetup, one-on-one,
// a week from now in the evening. "vsAverage" compares it with the same meetup with an
// average person you know, so lists, the profile and the cost model always agree.
function meetupProbe(): EventRow {
  const start = new Date(Date.now() + 7 * 86_400_000);
  start.setHours(19, 0, 0, 0);
  return {
    id: -1,
    title: 'probe',
    start: start.toISOString(),
    end: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
    activity_type: 'hangout',
    group_size: 2,
    is_work: 0,
    source: 'manual',
    mandatory: 0,
  };
}

function meetupCosts(): Map<number, number> {
  const probe = meetupProbe();
  const ids = (db.prepare('SELECT id FROM people').all() as { id: number }[]).map((r) => r.id);
  return new Map(ids.map((id) => [id, Math.round(predictEventCost(probe, [id]).predictedCost)]));
}

const average = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export const peopleRouter = Router();

interface PersonRow {
  id: number;
  display_name: string;
  relationship: string;
  confirmed_label: string | null;
  vibe: string | null;
}

interface ScoreRow {
  w_cost: number;
  w_enjoy: number;
  msg_score: number;
  n_events: number;
  confidence: number;
  personality_note: string | null;
}

peopleRouter.get('/', (req, res) => {
  const relationship = req.query.relationship as string | undefined;
  const rows = (
    relationship
      ? db.prepare('SELECT * FROM people WHERE relationship = ? ORDER BY display_name').all(relationship)
      : db.prepare('SELECT * FROM people ORDER BY display_name').all()
  ) as PersonRow[];

  const withScores = rows.map((p) => {
    const score = db.prepare('SELECT * FROM person_scores WHERE person_id = ?').get(p.id) as ScoreRow | undefined;
    return { ...p, score: score ?? null };
  });

  res.json(withScores);
});

// GET /api/people/overview — one row per person with the same numbers the profile shows.
peopleRouter.get('/overview', (_req, res) => {
  const people = db.prepare('SELECT * FROM people ORDER BY display_name').all() as PersonRow[];
  for (const p of people) refreshAutoTraits(p.id);
  const costs = meetupCosts();
  const avg = average([...costs.values()]);
  const rows = people.map((p) => {
    const score = db.prepare('SELECT * FROM person_scores WHERE person_id = ?').get(p.id) as ScoreRow | undefined;
    const stats = latestStats(p.id);
    const t = traitsOf(p.id);
    const meetupCost = costs.get(p.id) ?? Math.round(avg);
    return {
      id: p.id,
      display_name: p.display_name,
      relationship: p.relationship,
      traits: t.effective,
      learned: t.auto.filter((a) => !t.off.includes(a.trait)).map((a) => a.trait),
      meetupCost,
      vsAverage: Math.round(meetupCost - avg),
      needsBuffer: t.effective.some((x) => TRAITS[x].buffer),
      enjoy: score?.w_enjoy ?? 0,
      ratedPlans: score?.n_events ?? 0,
      chatMessages: stats ? stats.msgs_in + stats.msgs_out : 0,
      note: currentBlurb(score?.personality_note ?? null),
    };
  });
  rows.sort((a, b) => a.vsAverage - b.vsAverage);
  res.json({ averageMeetup: Math.round(avg), people: rows });
});

// GET /api/people/rankings — chargers/drainers split by relationship, plus the fun-but-draining quadrant
peopleRouter.get('/rankings', (_req, res) => {
  type Ranked = {
    id: number; display_name: string; relationship: string; w_cost: number; w_enjoy: number;
    n_events: number; confidence: number; msg_score: number; source: 'events' | 'messages';
  };
  const rows = (db
    .prepare(
      `SELECT p.id, p.display_name, p.relationship, s.w_cost, s.w_enjoy, s.n_events, s.confidence, s.msg_score
       FROM people p JOIN person_scores s ON s.person_id = p.id
       WHERE s.n_events > 0`
    )
    .all() as Omit<Ranked, 'source'>[]).map((r) => ({ ...r, source: 'events' as const }));

  // People known only from messaging: how you text them (reply speed, who starts, effort,
  // enthusiasm) already says whether they're likely to charge or drain you. Their weight
  // is the same estimate the cost model uses, so the lists match the predictions.
  const fromMessages = (db
    .prepare(
      `SELECT p.id, p.display_name, p.relationship, s.w_cost, s.w_enjoy, s.n_events, s.confidence, s.msg_score
       FROM people p JOIN person_scores s ON s.person_id = p.id
       WHERE s.n_events = 0 AND ABS(s.msg_score) >= 0.2`
    )
    .all() as Omit<Ranked, 'source'>[]).map((r) => ({ ...r, w_cost: Math.round(-r.msg_score * 8 * 10) / 10, source: 'messages' as const }));

  const all: Ranked[] = [...rows, ...fromMessages];
  const chargers = all.filter((r) => r.w_cost <= 0).sort((a, b) => a.w_cost - b.w_cost);
  const drainers = all.filter((r) => r.w_cost > 0).sort((a, b) => b.w_cost - a.w_cost);
  const funButDraining = rows.filter((r) => r.w_cost > 5 && r.w_enjoy > 0.5);

  res.json({ chargers, drainers, funButDraining, quadrant: rows });
});

// GET /api/people/:id/profile — everything the app knows about someone, in plain words.
peopleRouter.get('/:id/profile', (req, res) => {
  const id = Number(req.params.id);
  const person = db.prepare('SELECT * FROM people WHERE id = ?').get(id) as PersonRow | undefined;
  if (!person) return res.status(404).json({ error: 'not found' });
  refreshAutoTraits(id);
  const score = db.prepare('SELECT * FROM person_scores WHERE person_id = ?').get(id) as ScoreRow | undefined;
  const stats = latestStats(id);
  const traits = traitsOf(id);

  const chat = stats
    ? {
        messages: stats.msgs_in + stats.msgs_out,
        youStart: Math.round(stats.initiated * 100),
        yourReplySpeed:
          stats.reply_speed_ratio === null ? null : stats.reply_speed_ratio <= 0.8 ? 'faster than usual' : stats.reply_speed_ratio >= 1.4 ? 'slower than usual' : 'as usual',
        theirReplyMin: stats.their_reply_min,
        tone: [
          (stats.their_warmth ?? 0) >= 0.2 && 'warm',
          (stats.their_stress ?? 0) >= 0.15 && 'tense',
          (stats.their_requests ?? 0) >= 0.35 && 'lots of asks',
          (stats.dry_ratio ?? 0) >= 0.45 && 'you keep it short',
          (stats.enthusiasm ?? 0) >= 0.4 && 'you are upbeat',
        ].filter(Boolean),
      }
    : null;

  const events = db
    .prepare(
      `SELECT e.id, e.title, e.start, e.end, r.battery_delta
       FROM events e JOIN event_people ep ON ep.event_id = e.id
       LEFT JOIN ratings r ON r.event_id = e.id
       WHERE ep.person_id = ? ORDER BY e.start DESC LIMIT 40`
    )
    .all(id) as { id: number; title: string; start: string; end: string; battery_delta: number | null }[];
  const now = Date.now();
  const upcoming = events.filter((e) => new Date(e.start).getTime() > now).reverse().slice(0, 5);
  const rated = events.filter((e) => e.battery_delta !== null);

  const costs = meetupCosts();
  const meetupCost = costs.get(id) ?? 0;
  const avg = average([...costs.values()]);

  res.json({
    ...person,
    score: score ? { ...score, personality_note: currentBlurb(score.personality_note) } : null,
    traits: {
      effective: traits.effective,
      auto: traits.auto,
      off: traits.off,
      all: ALL_TRAITS.map((t) => ({ id: t, ...TRAITS[t] })),
    },
    chat,
    effect: { meetupCost, vsAverage: Math.round(meetupCost - avg) },
    history: { rated: rated.length, avgBatteryDelta: rated.length ? Math.round(rated.reduce((s, e) => s + (e.battery_delta ?? 0), 0) / rated.length) : null },
    upcoming,
  });
});

// PUT /api/people/:id/traits { trait, on } — your choice beats the automatic one.
peopleRouter.put('/:id/traits', (req, res) => {
  const { trait, on } = req.body as { trait: Trait; on: boolean };
  if (!ALL_TRAITS.includes(trait)) return res.status(400).json({ error: 'unknown trait' });
  res.json(setTrait(Number(req.params.id), trait, Boolean(on)));
  import('../autopilot/recovery.js').then((m) => m.kickAutopilot());
});

peopleRouter.get('/:id', (req, res) => {
  const person = db.prepare('SELECT * FROM people WHERE id = ?').get(req.params.id) as PersonRow | undefined;
  if (!person) return res.status(404).json({ error: 'not found' });
  const score = db.prepare('SELECT * FROM person_scores WHERE person_id = ?').get(person.id) as
    | ScoreRow
    | undefined;
  res.json({ ...person, score: score ?? null });
});

peopleRouter.post('/', (req, res) => {
  const { display_name, relationship } = req.body as { display_name: string; relationship?: string };
  const result = db
    .prepare('INSERT INTO people (display_name, relationship) VALUES (?, ?)')
    .run(display_name, relationship ?? 'private');
  res.status(201).json({ id: result.lastInsertRowid });
});

peopleRouter.patch('/:id', (req, res) => {
  const { confirmed_label, relationship, vibe } = req.body as {
    confirmed_label?: string;
    relationship?: string;
    vibe?: 'energizes' | 'dislike' | null;
  };
  if (confirmed_label) {
    db.prepare('UPDATE people SET confirmed_label = ? WHERE id = ?').run(confirmed_label, req.params.id);
  }
  if (relationship) {
    db.prepare('UPDATE people SET relationship = ? WHERE id = ?').run(relationship, req.params.id);
  }
  if (vibe !== undefined) {
    db.prepare('UPDATE people SET vibe = ? WHERE id = ?').run(vibe, req.params.id);
  }
  res.json({ ok: true });
});
