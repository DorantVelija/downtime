import { Router } from 'express';
import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { simulateWeek, moodFromForecast, type SimEvent } from '../scoring/batterySim.js';
import { getPreferences } from './preferences.js';
import { materializeRoutines } from '../routines/materialize.js';

export const predictionsRouter = Router();

function getRecoveryRate(): number {
  const user = db.prepare('SELECT recovery_rate_per_hour FROM users WHERE id = 1').get() as {
    recovery_rate_per_hour: number;
  };
  return user.recovery_rate_per_hour;
}

function costForEvent(event: EventRow): number {
  const rating = db.prepare('SELECT battery_delta FROM ratings WHERE event_id = ?').get(event.id) as
    | { battery_delta: number }
    | undefined;
  if (rating) return -rating.battery_delta; // stored as drain-positive
  return predictEventCost(event, getAttendeeIds(event.id)).predictedCost;
}

/** Battery "now" = walk the last 48h of events forward from a full battery, using the
 * actual rating where logged and the model's prediction otherwise. */
function computeBatteryNow(): number {
  const now = new Date();
  const windowStart = new Date(now.getTime() - 48 * 3_600_000);
  const events = db
    .prepare('SELECT * FROM events WHERE start >= ? AND start <= ? ORDER BY start ASC')
    .all(windowStart.toISOString(), now.toISOString()) as EventRow[];

  const recoveryRate = getRecoveryRate();
  let battery = 100;
  let cursor = windowStart;

  for (const event of events) {
    const start = new Date(event.start);
    const end = new Date(Math.min(new Date(event.end).getTime(), now.getTime()));
    if (start > cursor) {
      const freeHours = (start.getTime() - cursor.getTime()) / 3_600_000;
      battery = Math.min(100, battery + freeHours * recoveryRate);
    }
    battery = Math.max(0, battery - costForEvent(event));
    cursor = end > cursor ? end : cursor;
  }

  if (cursor < now) {
    const freeHours = (now.getTime() - cursor.getTime()) / 3_600_000;
    battery = Math.min(100, battery + freeHours * recoveryRate);
  }

  return Math.round(battery);
}

// GET /api/predictions/week — the Week tab's whole payload in one call
predictionsRouter.get('/week', (_req, res) => {
  const now = new Date();
  const weekEnd = new Date(now.getTime() + 7 * 86_400_000);

  // Covers both the lookback computeBatteryNow needs and the forward forecast window.
  materializeRoutines(new Date(now.getTime() - 48 * 3_600_000), weekEnd);

  const events = db
    .prepare('SELECT * FROM events WHERE start >= ? AND start <= ? ORDER BY start ASC')
    .all(now.toISOString(), weekEnd.toISOString()) as EventRow[];

  const simEvents: SimEvent[] = events.map((e) => ({
    start: e.start,
    end: e.end,
    predictedCost: predictEventCost(e, getAttendeeIds(e.id)).predictedCost,
    mandatory: Boolean(e.mandatory),
  }));

  const preferences = getPreferences();
  const batteryNow = computeBatteryNow();
  const recoveryRate = getRecoveryRate();
  const forecast = simulateWeek(batteryNow, simEvents, recoveryRate, now, 7, preferences);
  const mood = moodFromForecast(forecast);

  const budget = db.prepare('SELECT weekly_budget FROM users WHERE id = 1').get() as { weekly_budget: number };
  const optionalCost = simEvents.filter((e) => !e.mandatory).reduce((s, e) => s + Math.max(e.predictedCost, 0), 0);

  const mandatoryCount = events.filter((e) => e.mandatory).length;
  const optionalCount = events.length - mandatoryCount;

  res.json({
    batteryNow,
    forecast,
    mood,
    budget: { total: budget.weekly_budget, spent: Math.round(optionalCost) },
    commitments: { mandatory: mandatoryCount, optional: optionalCount },
  });
});
