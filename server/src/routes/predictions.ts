import { Router } from 'express';
import { db } from '../db/client.js';
import { computeWeek } from '../scoring/forecast.js';

export const predictionsRouter = Router();

// GET /api/predictions/week — the Week tab's whole payload in one call
predictionsRouter.get('/week', (_req, res) => {
  const { batteryNow, forecast, mood, events, simEvents, signals, modelBattery } = computeWeek();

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
    signals,
    modelBattery,
  });
});
