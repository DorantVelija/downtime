import { Router } from 'express';
import { db } from '../db/client.js';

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

// GET /api/people/rankings — chargers/drainers split by relationship, plus the fun-but-draining quadrant
peopleRouter.get('/rankings', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.id, p.display_name, p.relationship, s.w_cost, s.w_enjoy, s.n_events, s.confidence
       FROM people p JOIN person_scores s ON s.person_id = p.id
       WHERE s.n_events > 0`
    )
    .all() as { id: number; display_name: string; relationship: string; w_cost: number; w_enjoy: number; n_events: number; confidence: number }[];

  const chargers = rows.filter((r) => r.w_cost <= 0).sort((a, b) => a.w_cost - b.w_cost);
  const drainers = rows.filter((r) => r.w_cost > 0).sort((a, b) => b.w_cost - a.w_cost);
  const funButDraining = rows.filter((r) => r.w_cost > 5 && r.w_enjoy > 0.5);

  res.json({ chargers, drainers, funButDraining, quadrant: rows });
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
