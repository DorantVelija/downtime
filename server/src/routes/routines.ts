import { Router } from 'express';
import { db } from '../db/client.js';
import { materializeRoutines, removeFutureOccurrences, removeAllUnratedOccurrences } from '../routines/materialize.js';
import { kickAutopilot } from '../autopilot/recovery.js';
import { pushRoutine, removeRoutineFromGoogle, kickRoutineSync } from '../calendar/routineSync.js';

export const routinesRouter = Router();

interface RoutineBody {
  title: string;
  activity_type: string;
  days_of_week: string[]; // ['mon','wed']
  start_time: string; // 'HH:MM'
  duration_hours: number;
  mandatory: boolean;
  is_work: boolean;
}

function materializeAhead(): void {
  materializeRoutines(new Date(), new Date(Date.now() + 30 * 86_400_000));
}

routinesRouter.get('/', (_req, res) => {
  const rows = db.prepare('SELECT * FROM routines WHERE active = 1 ORDER BY start_time').all();
  res.json(rows);
});

routinesRouter.post('/', (req, res) => {
  const body = req.body as RoutineBody;
  const result = db
    .prepare(
      `INSERT INTO routines (title, activity_type, days_of_week, start_time, duration_hours, mandatory, is_work)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      body.title,
      body.activity_type,
      body.days_of_week.join(','),
      body.start_time,
      body.duration_hours,
      body.mandatory ? 1 : 0,
      body.is_work ? 1 : 0
    );

  materializeAhead();
  kickAutopilot();
  kickRoutineSync(() => pushRoutine(Number(result.lastInsertRowid))); // onto Google Calendar
  res.status(201).json({ id: result.lastInsertRowid });
});

routinesRouter.patch('/:id', (req, res) => {
  const body = req.body as Partial<RoutineBody> & { active?: boolean };
  const existing = db.prepare('SELECT * FROM routines WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });

  const fields: string[] = [];
  const values: unknown[] = [];
  if (body.title !== undefined) (fields.push('title = ?'), values.push(body.title));
  if (body.activity_type !== undefined) (fields.push('activity_type = ?'), values.push(body.activity_type));
  if (body.days_of_week !== undefined) (fields.push('days_of_week = ?'), values.push(body.days_of_week.join(',')));
  if (body.start_time !== undefined) (fields.push('start_time = ?'), values.push(body.start_time));
  if (body.duration_hours !== undefined) (fields.push('duration_hours = ?'), values.push(body.duration_hours));
  if (body.mandatory !== undefined) (fields.push('mandatory = ?'), values.push(body.mandatory ? 1 : 0));
  if (body.is_work !== undefined) (fields.push('is_work = ?'), values.push(body.is_work ? 1 : 0));
  if (body.active !== undefined) (fields.push('active = ?'), values.push(body.active ? 1 : 0));

  if (fields.length > 0) {
    db.prepare(`UPDATE routines SET ${fields.join(', ')} WHERE id = ?`).run(...values, req.params.id);
  }

  // Clear upcoming copies first so a changed day/time doesn't leave the old ones behind.
  removeFutureOccurrences(Number(req.params.id));
  if (body.active !== false) materializeAhead();
  kickAutopilot();
  kickRoutineSync(() => pushRoutine(Number(req.params.id)));
  res.json({ ok: true });
});

routinesRouter.delete('/:id', (req, res) => {
  db.prepare('UPDATE routines SET active = 0 WHERE id = ?').run(req.params.id);
  removeAllUnratedOccurrences(Number(req.params.id));
  kickAutopilot();
  kickRoutineSync(() => removeRoutineFromGoogle(Number(req.params.id)));
  res.json({ ok: true });
});
