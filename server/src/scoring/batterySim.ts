import type { SocialPreferences } from '../routes/preferences.js';

export interface SimEvent {
  start: string;
  end: string;
  predictedCost: number;
  mandatory?: boolean;
}

export interface Willingness {
  score: number; // 0..100, distinct from raw battery
  label: 'Low' | 'Medium' | 'High';
}

/** A recovery block whose recharge method has its own learned rate: the extra % per hour
 * on top of the global rate (negative if that method recharges you less). */
export interface BlockBonus {
  start: string;
  end: string;
  extraPerHour: number;
}

export interface DayForecast {
  date: string; // YYYY-MM-DD
  endOfDayBattery: number;
  /** Extra recovery that day from recharge blocks with a learned method. */
  methodBonus?: number;
  overbooked: boolean;
  mandatoryHours: number;
  freeHours: number;
  willingness: Willingness;
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

function dateKey(d: Date): string {
  // Local date, not UTC — toISOString() would roll back a day for evening timezones.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Willingness to take on MORE optional plans — deliberately separate from both "free
 * time" (a calendar gap) and raw battery. A full mandatory day can leave the calendar
 * technically open while willingness is still Low, which is the whole point of tracking
 * it separately: being free doesn't mean you have the energy or desire to socialize. */
function computeWillingness(endOfDayBattery: number, mandatoryHours: number, prefs: SocialPreferences): Willingness {
  let score = endOfDayBattery;
  score -= mandatoryHours * 4; // a demanding day chips at willingness beyond its raw battery cost
  if (prefs.socialEnergy === 'drained') score -= 10;
  if (prefs.socialEnergy === 'energized') score += 10;
  if (prefs.spontaneity === 'spontaneous') score += 5; // more open to a last-minute plan either way

  score = clamp(score);
  const label = score >= 60 ? 'High' : score >= 35 ? 'Medium' : 'Low';
  return { score: Math.round(score), label };
}

function shiftWillingness(w: Willingness, delta: number): Willingness {
  if (!delta) return w;
  const score = Math.round(clamp(w.score + delta));
  return { score, label: score >= 60 ? 'High' : score >= 35 ? 'Medium' : 'Low' };
}

/** Walks forward day by day, draining battery by each day's event costs and
 * refilling it at recoveryRate for the hours not spent in an event that day. */
export function simulateWeek(
  startBattery: number,
  events: SimEvent[],
  recoveryRatePerHour: number,
  from: Date = new Date(),
  days = 7,
  preferences: SocialPreferences = {},
  /** From body signals: per day, a multiplier on plan costs and a willingness shift. */
  dayAdjust: { drain?: number[]; willingness?: number[] } = {},
  /** Recharge blocks with a learned per-method rate. */
  blockBonus: BlockBonus[] = []
): DayForecast[] {
  let battery = startBattery;
  const forecast: DayForecast[] = [];

  for (let d = 0; d < days; d++) {
    const dayStart = new Date(from);
    dayStart.setDate(dayStart.getDate() + d);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const dayEvents = events.filter((e) => {
      const s = new Date(e.start);
      return s >= dayStart && s < dayEnd;
    });

    const eventHours = dayEvents.reduce((sum, e) => {
      const hours = (new Date(e.end).getTime() - new Date(e.start).getTime()) / 3_600_000;
      return sum + Math.max(hours, 0.25);
    }, 0);
    const mandatoryHours = dayEvents
      .filter((e) => e.mandatory)
      .reduce((sum, e) => sum + Math.max((new Date(e.end).getTime() - new Date(e.start).getTime()) / 3_600_000, 0.25), 0);
    const freeHours = Math.max(0, 24 - eventHours);
    // Body signals scale draining plans only; recharging ones (negative cost) stay as they are.
    const drainMult = dayAdjust.drain?.[d] ?? 1;
    const totalCost = dayEvents.reduce((sum, e) => sum + (e.predictedCost > 0 ? e.predictedCost * drainMult : e.predictedCost), 0);

    const bonus = blockBonus
      .filter((b) => {
        const s = new Date(b.start);
        return s >= dayStart && s < dayEnd;
      })
      .reduce((sum, b) => sum + Math.max(0, (new Date(b.end).getTime() - new Date(b.start).getTime()) / 3_600_000) * b.extraPerHour, 0);

    battery = clamp(battery + freeHours * recoveryRatePerHour + bonus - totalCost);

    forecast.push({
      date: dateKey(dayStart),
      endOfDayBattery: Math.round(battery),
      methodBonus: Math.round(bonus * 10) / 10,
      overbooked: battery < 40,
      mandatoryHours: Math.round(mandatoryHours * 10) / 10,
      freeHours: Math.round(freeHours * 10) / 10,
      willingness: shiftWillingness(computeWillingness(battery, mandatoryHours, preferences), dayAdjust.willingness?.[d] ?? 0),
    });
  }

  return forecast;
}

export function moodFromForecast(forecast: DayForecast[]): { mood: string; reason: string } {
  const avg = forecast.reduce((s, f) => s + f.endOfDayBattery, 0) / forecast.length;
  const overbookedDays = forecast.filter((f) => f.overbooked).length;
  if (avg >= 70) return { mood: 'Energized', reason: 'a light week with room to recover' };
  if (avg >= 50) return { mood: 'Steady', reason: 'a balanced mix of plans and recovery' };
  if (avg >= 30)
    return { mood: 'Tired', reason: `${overbookedDays} day${overbookedDays === 1 ? '' : 's'} running low this week` };
  return { mood: 'Depleted', reason: `${overbookedDays} overbooked days back to back` };
}
