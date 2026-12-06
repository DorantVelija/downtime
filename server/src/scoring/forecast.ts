import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from './costModel.js';
import { simulateWeek, moodFromForecast, type SimEvent, type DayForecast, type BlockBonus } from './batterySim.js';
import { methodRate } from '../learning/recoveryMethods.js';
import { getPreferences } from '../routes/preferences.js';
import { materializeRoutines } from '../routines/materialize.js';
import { getEnergySignals, adjustBattery, type EnergySignals } from '../wellbeing.js';

export function getRecoveryRate(): number {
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
export function computeBatteryNow(): number {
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

export interface WeekSnapshot {
  batteryNow: number;
  forecast: DayForecast[];
  mood: { mood: string; reason: string };
  events: EventRow[];
  simEvents: SimEvent[];
  signals: EnergySignals;
  modelBattery: number;
  blockBonus: BlockBonus[];
}

/** Upcoming recharge blocks whose method has its own learned rate: the difference from the
 * global rate per hour (free time already counts them at the global rate). */
function recoveryBlockBonus(from: Date, to: Date): BlockBonus[] {
  const g = getRecoveryRate();
  const rows = db
    .prepare("SELECT start, end, method FROM recovery_blocks WHERE status = 'accepted' AND method IS NOT NULL AND end > ? AND start < ?")
    .all(from.toISOString(), to.toISOString()) as { start: string; end: string; method: string }[];
  return rows
    .map((r) => ({ start: r.start < from.toISOString() ? from.toISOString() : r.start, end: r.end, extraPerHour: methodRate(r.method) - g }))
    .filter((b) => Math.abs(b.extraPerHour) >= 0.05);
}

/** One shared computation of "this week" used by the Week tab, the autopilot and the
 * voice assistant, so they always agree on the numbers. */
export function computeWeek(): WeekSnapshot {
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

  // Calendar model first, then what you've told us / how you're behaving right now.
  const modelBattery = computeBatteryNow();
  const signals = getEnergySignals(now);
  const batteryNow = adjustBattery(modelBattery, signals);
  const blockBonus = recoveryBlockBonus(now, weekEnd);
  const forecast = simulateWeek(batteryNow, simEvents, getRecoveryRate(), now, 7, getPreferences(), signals.dayAdjust, blockBonus);
  return { batteryNow, forecast, mood: moodFromForecast(forecast), events, simEvents, signals, modelBattery, blockBonus };
}
