// Which recharge actually works for you. Every recovery block remembers what it suggested
// (a walk, a nap, a show...). How you were afterwards says how well that went:
//   - next-day HRV against your normal (higher = your body recovered),
//   - energy check-ins in the 18 hours after the block against your usual level.
// Per method that becomes its own recovery rate (% battery per hour), used by the forecast
// instead of the one global number, and the method that works best is suggested first.
// Few data points pull a method's rate toward the global one, so one good nap doesn't
// make naps a miracle cure.
import { db } from '../db/client.js';
import { getPreferences } from '../routes/preferences.js';
import { dateKey } from '../routines/materialize.js';
import { rainDuring } from './weather.js';

export const METHODS: Record<string, { label: string; outdoor?: boolean }> = {
  alone_time: { label: 'alone time' },
  sleep: { label: 'a nap' },
  exercise: { label: 'a workout' },
  nature: { label: 'a walk outside', outdoor: true },
  screen_time: { label: 'a show or a game' },
  creative: { label: 'something creative' },
};

export const methodLabel = (m: string | null | undefined): string => (m && METHODS[m]?.label) || 'me time';

/** "a walk outside" -> 'nature' (for blocks made before methods were stored). */
export function methodFromLabel(label: string): string | null {
  const hit = Object.entries(METHODS).find(([, v]) => v.label === label.trim().toLowerCase());
  return hit ? hit[0] : null;
}

export interface LearnedMethod {
  method: string;
  label: string;
  /** % battery per hour in a block with this method. */
  rate: number;
  /** How you were afterwards vs your normal, in % (positive = better). */
  effect: number;
  n: number;
}

const SHRINK = 3;
const sqlUtc = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);

export function globalRate(): number {
  return (db.prepare('SELECT recovery_rate_per_hour AS r FROM users WHERE id = 1').get() as { r: number }).r;
}

/** Your recharge methods from the quiz / Settings, in your order. */
export function userMethods(): string[] {
  return (getPreferences().recoveryMethods ?? []).filter((m) => METHODS[m]);
}

function outcomeOf(block: { start: string; end: string }): number | null {
  const end = new Date(block.end);
  const parts: number[] = [];

  const next = new Date(end);
  next.setDate(next.getDate() + 1);
  const day = dateKey(next);
  const hrv = db.prepare('SELECT AVG(hrv) AS v FROM wellness_daily WHERE date = ? AND hrv IS NOT NULL').get(day) as { v: number | null };
  const base = db
    .prepare(`SELECT AVG(hrv) AS v, COUNT(hrv) AS n FROM wellness_daily WHERE date < ? AND date >= date(?, '-14 days') AND hrv IS NOT NULL`)
    .get(day, day) as { v: number | null; n: number };
  if (hrv.v !== null && base.v && base.n >= 3) parts.push((hrv.v / base.v - 1) * 100);

  const after = db
    .prepare('SELECT AVG(level) AS a, COUNT(*) AS n FROM energy_checkins WHERE created_at > ? AND created_at <= ?')
    .get(sqlUtc(end), sqlUtc(new Date(end.getTime() + 18 * 3_600_000))) as { a: number | null; n: number };
  const usual = db
    .prepare("SELECT AVG(level) AS a, COUNT(*) AS n FROM energy_checkins WHERE created_at > datetime('now', '-60 days')")
    .get() as { a: number | null; n: number };
  if (after.n > 0 && after.a !== null && usual.a !== null && usual.n >= 3) parts.push((after.a - usual.a) * 15);

  return parts.length ? parts.reduce((s, x) => s + x, 0) / parts.length : null;
}

let learnedAt = 0;

/** Re-learns every method's rate from past blocks (cheap; throttled unless forced). */
export function learnRecoveryMethods(force = false): LearnedMethod[] {
  if (!force && Date.now() - learnedAt < 30 * 60_000) return learnedMethods();
  learnedAt = Date.now();
  const blocks = db
    .prepare(
      `SELECT start, end, method FROM recovery_blocks
       WHERE status = 'accepted' AND method IS NOT NULL AND end < ? AND end > ?`
    )
    .all(new Date().toISOString(), new Date(Date.now() - 60 * 86_400_000).toISOString()) as { start: string; end: string; method: string }[];

  const byMethod = new Map<string, number[]>();
  for (const b of blocks) {
    const o = outcomeOf(b);
    if (o === null) continue;
    byMethod.set(b.method, [...(byMethod.get(b.method) ?? []), o]);
  }
  const g = globalRate();
  db.prepare('DELETE FROM recovery_methods').run();
  const put = db.prepare("INSERT INTO recovery_methods (method, rate, effect, n, updated_at) VALUES (?, ?, ?, ?, datetime('now'))");
  for (const [method, outcomes] of byMethod) {
    const n = outcomes.length;
    const effect = outcomes.reduce((s, x) => s + x, 0) / n;
    const raw = 1 + Math.max(-0.4, Math.min(0.5, effect / 50));
    const factor = 1 + (raw - 1) * (n / (n + SHRINK));
    put.run(method, Math.round(g * factor * 100) / 100, Math.round(effect * 10) / 10, n);
  }
  return learnedMethods();
}

export function learnedMethods(): LearnedMethod[] {
  return (db.prepare('SELECT method, rate, effect, n FROM recovery_methods ORDER BY rate DESC').all() as Omit<LearnedMethod, 'label'>[]).map((m) => ({
    ...m,
    label: methodLabel(m.method),
  }));
}

/** Recovery per hour in a block with this method: learned, else the global rate. */
export function methodRate(method: string | null | undefined): number {
  if (!method) return globalRate();
  const r = db.prepare('SELECT rate FROM recovery_methods WHERE method = ?').get(method) as { rate: number } | undefined;
  return r?.rate ?? globalRate();
}

/** Your best method, if it's clearly better than average after 2+ tries. */
export function bestMethod(): LearnedMethod | null {
  const mine = new Set(userMethods());
  const g = globalRate();
  return learnedMethods().find((m) => mine.has(m.method) && m.n >= 2 && m.rate >= g * 1.05) ?? null;
}

/** What to suggest for a block: what works best for you first, otherwise taking turns
 * through your methods; an outdoor one is skipped when rain is expected then. */
export async function chooseMethod(seed: number, start: string, end: string): Promise<{ method: string | null; note: string | null }> {
  const mine = userMethods();
  if (mine.length === 0) return { method: null, note: null };
  const best = bestMethod();
  const turn = mine.map((_, i) => mine[(seed + i) % mine.length]);
  const order = best ? [best.method, ...turn.filter((m) => m !== best.method)] : turn;
  let note = best ? 'works best for you' : null;
  for (const m of order) {
    if (METHODS[m].outdoor && (await rainDuring(start, end)) === true) {
      note = `rain expected, so not ${METHODS[m].label}`;
      continue;
    }
    return { method: m, note: m === best?.method || note?.startsWith('rain') ? note : null };
  }
  return { method: order[0], note: null };
}

/** The next of your methods that isn't outdoors (for a rainy block). */
export function indoorAlternative(current: string): string {
  const mine = userMethods();
  const i = mine.indexOf(current);
  const rotated = i < 0 ? mine : [...mine.slice(i + 1), ...mine.slice(0, i)];
  return rotated.find((m) => !METHODS[m].outdoor) ?? 'alone_time'; // only outdoor ones: a quiet hour inside
}
