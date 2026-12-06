// Signals about how you're doing *right now*, beyond the calendar:
//   1. Self-report: "how's your energy?" (1-5) from a tap or voice. Strongest signal; it
//      pulls the modelled battery toward what you actually feel, fading over ~6 hours.
//   2. Scrolling: opt-in minutes on social/video sites from the browser extension. Heavy
//      scrolling, and especially late-night scrolling, is a classic "running on empty" sign.
//   3. Messaging fatigue: if you're replying slower than your own usual across chats today,
//      you probably don't have much social energy left, even if the calendar looks free.
// Each one is explained in plain words, so the Week tab can say *why* a number moved.
import { Router } from 'express';
import { db } from './db/client.js';
import { dateKey } from './routines/materialize.js';
import { getPreferences } from './routes/preferences.js';

export interface EnergySignals {
  selfReport: { level: number; at: string; hoursAgo: number } | null;
  scrollMinutesToday: number;
  lateNightMinutes: number;
  replySlowdown: number | null; // median of today's reply-speed ratios (1 = your usual)
  beforeBedMinutes: number; // browser scrolling in the hour before your bedtime through the night
  wellness: WellnessToday;
  batteryAdjust: { target: number | null; weight: number; delta: number };
  willingnessDelta: number;
  /** Per day of the forecast (0 = today): how much faster/slower plans drain you
   * (1 = normal, 1.2 = 20% more) and the change in willingness for extra plans. */
  dayAdjust: { drain: number[]; willingness: number[] };
  /** Each body signal and what it does, for the "Your body today" card. */
  body: BodyEffect[];
  /** Cycle effects are only used when you turned cycle tracking on. */
  cycleTracking: boolean;
  reasons: string[];
}

export interface BodyEffect {
  key: 'sleep' | 'steps' | 'heart' | 'hrv' | 'medication' | 'cycle' | 'screen';
  label: string; // "5.2h sleep"
  start: number; // battery points added to where you start the day
  drain: number; // multiplier on what plans cost
  willing: number; // willingness points
  note: string; // plain-words reason
}

export interface WellnessToday {
  sleepHours: number | null;
  steps: number | null;
  activeMinutes: number | null;
  restingHr: number | null;
  hrv: number | null;
  phoneScreenMinutes: number | null;
  phoneBeforeBedMinutes: number | null;
  medicationTaken: number | null;
  medicationScheduled: number | null;
  cycleDay: number | null;
  cycleLength: number | null;
  sources: string[];
}

const SELF_REPORT_HOURS = 6;

/** Your bedtime from a "sleep" routine if you set one, else 23:00. */
function bedtimeHour(): number {
  const r = db.prepare("SELECT start_time FROM routines WHERE active = 1 AND activity_type = 'sleep' LIMIT 1").get() as
    | { start_time: string }
    | undefined;
  return r ? Number(r.start_time.split(':')[0]) : 23;
}

/** Today's wellness numbers, newest non-empty value per field across all sources. */
export function wellnessToday(date: string): WellnessToday {
  const rows = db.prepare('SELECT * FROM wellness_daily WHERE date = ? ORDER BY updated_at DESC').all(date) as Record<string, unknown>[];
  const pick = (k: string) => {
    for (const r of rows) if (r[k] !== null && r[k] !== undefined) return Number(r[k]);
    return null;
  };
  return {
    sleepHours: pick('sleep_hours'),
    steps: pick('steps'),
    activeMinutes: pick('active_minutes'),
    restingHr: pick('resting_hr'),
    hrv: pick('hrv'),
    phoneScreenMinutes: pick('phone_screen_minutes'),
    phoneBeforeBedMinutes: pick('phone_before_bed_minutes'),
    medicationTaken: pick('medication_taken'),
    medicationScheduled: pick('medication_scheduled'),
    cycleDay: pick('cycle_day'),
    cycleLength: pick('cycle_length'),
    sources: [...new Set(rows.map((r) => String(r.source)))],
  };
}

function baseline(field: 'resting_hr' | 'hrv', beforeDate: string): number | null {
  const r = db
    .prepare(`SELECT AVG(${field}) AS v, COUNT(${field}) AS n FROM wellness_daily WHERE date < ? AND date >= date(?, '-14 days') AND ${field} IS NOT NULL`)
    .get(beforeDate, beforeDate) as { v: number | null; n: number };
  return r.n >= 3 ? r.v : null;
}
const LEVEL_TO_BATTERY = [0, 10, 30, 55, 80, 100]; // index = level 1..5

export function getEnergySignals(now = new Date()): EnergySignals {
  const reasons: string[] = [];

  const latest = db
    .prepare('SELECT level, created_at FROM energy_checkins ORDER BY id DESC LIMIT 1')
    .get() as { level: number; created_at: string } | undefined;
  let selfReport: EnergySignals['selfReport'] = null;
  let target: number | null = null;
  let weight = 0;
  if (latest) {
    const at = new Date(`${latest.created_at.replace(' ', 'T')}Z`);
    const hoursAgo = (now.getTime() - at.getTime()) / 3_600_000;
    if (hoursAgo < SELF_REPORT_HOURS) {
      selfReport = { level: latest.level, at: at.toISOString(), hoursAgo: Math.round(hoursAgo * 10) / 10 };
      target = LEVEL_TO_BATTERY[latest.level];
      weight = 0.7 * (1 - hoursAgo / SELF_REPORT_HOURS);
      const words = ['', 'exhausted', 'low', 'okay', 'good', 'great'][latest.level];
      reasons.push(`you said you feel ${words} ${hoursAgo < 1 ? 'just now' : `${Math.round(hoursAgo)}h ago`}`);
    }
  }

  const today = dateKey(now);
  const screen = db
    .prepare('SELECT COALESCE(SUM(minutes), 0) AS minutes, COALESCE(SUM(late_minutes), 0) AS late FROM screen_time WHERE date = ?')
    .get(today) as { minutes: number; late: number };
  let delta = 0;
  if (screen.minutes >= 180) {
    delta -= 10;
    reasons.push(`${Math.round(screen.minutes / 60)}h of scrolling today`);
  } else if (screen.minutes >= 90) {
    delta -= 5;
    reasons.push(`${Math.round(screen.minutes)} min of scrolling today`);
  }
  if (screen.late >= 20) {
    delta -= 8;
    reasons.push(`${Math.round(screen.late)} min of scrolling after midnight`);
  }

  // Browser scrolling around bedtime: last night = yesterday from (bedtime - 1h) + today until 05:00.
  const bed = bedtimeHour();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const hoursOf = (d: string) => {
    const rows = db.prepare('SELECT hours FROM screen_time WHERE date = ?').all(d) as { hours: string }[];
    const total: Record<number, number> = {};
    for (const r of rows) {
      try {
        for (const [h, m] of Object.entries(JSON.parse(r.hours || '{}') as Record<string, number>)) total[Number(h)] = (total[Number(h)] ?? 0) + Number(m);
      } catch {
        /* ignore bad rows */
      }
    }
    return total;
  };
  const yHours = hoursOf(dateKey(yesterday));
  const tHours = hoursOf(today);
  let beforeBedMinutes = 0;
  for (let h = Math.max(0, bed - 1); h <= 23; h++) beforeBedMinutes += yHours[h] ?? 0;
  for (let h = 0; h < 5; h++) beforeBedMinutes += tHours[h] ?? 0;
  if (beforeBedMinutes >= 30 && screen.late < 20) {
    delta -= 6;
    reasons.push(`${Math.round(beforeBedMinutes)} min of scrolling around bedtime last night`);
  }

  const screenDelta = delta; // browser scrolling only, before body signals
  // Body signals (phone/watch apps, or demo data): each moves where you start the day,
  // how hard plans hit, and how open you are to more plans.
  const wellness = wellnessToday(today);
  const body = bodyEffects(wellness, today, now, beforeBedMinutes);
  for (const e of body) {
    delta += e.start;
    if (e.start !== 0 || e.drain !== 1 || e.willing !== 0) reasons.push(e.note);
  }
  const cycle = cycleInfo(wellness);
  const drain: number[] = [];
  const willingness: number[] = [];
  for (let d = 0; d < 7; d++) {
    if (d === 0) {
      drain.push(clampDrain(body.reduce((m, e) => m * e.drain, 1)));
      willingness.push(body.reduce((w, e) => w + e.willing, 0));
    } else {
      // Sleep, heart and medication are about today; the cycle can be projected ahead.
      const c = cycle ? cyclePhase(((cycle.day - 1 + d) % cycle.length) + 1, cycle.length) : null;
      drain.push(clampDrain(c ? c.drain : 1));
      willingness.push(c ? c.willing : 0);
    }
  }

  // Latest reply-speed ratio per person updated today (1 = your usual speed).
  const ratios = (db
    .prepare(
      `SELECT ms.reply_speed_ratio AS r FROM message_stats ms
       WHERE ms.id IN (SELECT MAX(id) FROM message_stats WHERE created_at >= ? AND reply_speed_ratio IS NOT NULL GROUP BY person_id)`
    )
    .all(new Date(now.getTime() - 24 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19)) as { r: number }[]).map((x) => x.r);
  let replySlowdown: number | null = null;
  let willingnessDelta = 0;
  if (ratios.length >= 2) {
    const sorted = [...ratios].sort((a, b) => a - b);
    replySlowdown = sorted[Math.floor(sorted.length / 2)];
    if (replySlowdown >= 1.4) {
      willingnessDelta -= 12;
      reasons.push(`you're replying ${replySlowdown.toFixed(1)}x slower than usual on WhatsApp`);
    } else if (replySlowdown <= 0.7) {
      willingnessDelta += 6;
      reasons.push('you\'re replying faster than usual on WhatsApp');
    }
  }

  return {
    selfReport,
    scrollMinutesToday: Math.round(screen.minutes),
    lateNightMinutes: Math.round(screen.late),
    replySlowdown,
    beforeBedMinutes: Math.round(beforeBedMinutes),
    wellness,
    batteryAdjust: { target, weight: Math.round(weight * 100) / 100, delta },
    willingnessDelta: willingnessDelta + Math.round(screenDelta / 2) + willingness[0],
    cycleTracking: Boolean(getPreferences().cycleTracking),
    dayAdjust: {
      drain: drain.map((x) => Math.round(x * 100) / 100),
      willingness: willingness.map((w, i) => (i === 0 ? willingnessDelta + Math.round(screenDelta / 2) + w : w)),
    },
    body,
    reasons,
  };
}


const clampDrain = (x: number) => Math.max(0.8, Math.min(1.5, x));

function cycleInfo(w: WellnessToday): { day: number; length: number } | null {
  if (!getPreferences().cycleTracking) return null;
  if (w.cycleDay === null || w.cycleDay < 1) return null;
  const length = w.cycleLength && w.cycleLength >= 21 && w.cycleLength <= 40 ? w.cycleLength : 28;
  return { day: ((w.cycleDay - 1) % length) + 1, length };
}

/** Typical energy pattern across a menstrual cycle. Everyone differs; your ratings and
 * check-ins still outweigh this over time. */
function cyclePhase(day: number, length: number): { name: string; start: number; drain: number; willing: number; note: string } {
  if (day <= 3) return { name: 'period', start: -8, drain: 1.15, willing: -8, note: `period, day ${day}: energy is often lower` };
  if (day <= 5) return { name: 'period', start: -4, drain: 1.08, willing: -4, note: `end of period (day ${day})` };
  if (day <= 12) return { name: 'follicular', start: 2, drain: 0.95, willing: 5, note: `follicular phase (day ${day}): energy usually rises` };
  if (day <= 16) return { name: 'ovulation', start: 3, drain: 0.95, willing: 6, note: `around ovulation (day ${day}): often the most social days` };
  if (day > length - 5) return { name: 'premenstrual', start: -4, drain: 1.1, willing: -6, note: `premenstrual days (day ${day}): things can feel heavier` };
  return { name: 'luteal', start: 0, drain: 1, willing: 0, note: `luteal phase (day ${day})` };
}

export function bodyEffects(w: WellnessToday, today: string, now: Date, browserBeforeBed: number): BodyEffect[] {
  const out: BodyEffect[] = [];
  if (w.sleepHours !== null) {
    const h = w.sleepHours;
    const [start, drain, willing] = h < 5 ? [-18, 1.2, -10] : h < 6 ? [-12, 1.12, -6] : h < 7 ? [-6, 1.05, -3] : h >= 8 ? [5, 0.95, 3] : [0, 1, 0];
    out.push({ key: 'sleep', label: `${h.toFixed(1)}h sleep`, start, drain, willing, note: start === 0 ? `${h.toFixed(1)}h of sleep: about normal` : `${h.toFixed(1)}h of sleep last night` });
  }
  if (w.steps !== null || w.activeMinutes !== null) {
    const steps = w.steps ?? 0;
    const label = w.steps !== null ? `${Math.round(steps).toLocaleString('en-US')} steps` : `${Math.round(w.activeMinutes!)} active min`;
    if (steps >= 10000) out.push({ key: 'steps', label, start: 4, drain: 0.95, willing: 4, note: 'a very active day (10k+ steps)' });
    else if (steps >= 8000 || (w.activeMinutes ?? 0) >= 30) out.push({ key: 'steps', label, start: 3, drain: 0.97, willing: 3, note: 'you were active today' });
    else if (now.getHours() >= 18 && steps < 2500) out.push({ key: 'steps', label, start: 0, drain: 1, willing: -3, note: 'barely moved today, which can feel sluggish' });
    else out.push({ key: 'steps', label, start: 0, drain: 1, willing: 0, note: `${label} so far` });
  }
  const hrBase = baseline('resting_hr', today);
  if (w.restingHr !== null) {
    const up = hrBase !== null ? w.restingHr - hrBase : 0;
    if (up >= 5) out.push({ key: 'heart', label: `${Math.round(w.restingHr)} bpm resting`, start: -5, drain: 1.1, willing: -5, note: `resting heart rate is ${Math.round(up)} above your normal` });
    else out.push({ key: 'heart', label: `${Math.round(w.restingHr)} bpm resting`, start: 0, drain: 1, willing: 0, note: 'resting heart rate is normal' });
  }
  const hrvBase = baseline('hrv', today);
  if (w.hrv !== null && hrvBase !== null && w.hrv <= hrvBase * 0.85) {
    out.push({ key: 'hrv', label: `HRV ${Math.round(w.hrv)} ms`, start: -5, drain: 1.1, willing: -4, note: 'heart rate variability is below your normal (body under stress)' });
  }
  if (w.medicationScheduled !== null && w.medicationScheduled > 0) {
    const taken = Math.min(w.medicationTaken ?? 0, w.medicationScheduled);
    const missed = w.medicationScheduled - taken;
    out.push(
      missed > 0
        ? { key: 'medication', label: `${taken}/${w.medicationScheduled} doses`, start: -6, drain: 1.1, willing: -4, note: `missed ${missed} medication dose${missed === 1 ? '' : 's'} today` }
        : { key: 'medication', label: `${taken}/${w.medicationScheduled} doses`, start: 0, drain: 1, willing: 0, note: 'medication taken' }
    );
  }
  const c = cycleInfo(w);
  if (c) {
    const ph = cyclePhase(c.day, c.length);
    out.push({ key: 'cycle', label: `Cycle day ${c.day}`, start: ph.start, drain: ph.drain, willing: ph.willing, note: ph.note });
  }
  if ((w.phoneBeforeBedMinutes ?? 0) >= 30 && browserBeforeBed < 30) {
    out.push({ key: 'screen', label: `${Math.round(w.phoneBeforeBedMinutes!)} min before bed`, start: -6, drain: 1.05, willing: -3, note: `${Math.round(w.phoneBeforeBedMinutes!)} min on your phone before bed` });
  } else if ((w.phoneScreenMinutes ?? 0) >= 240) {
    out.push({ key: 'screen', label: `${(w.phoneScreenMinutes! / 60).toFixed(1)}h screen time`, start: -5, drain: 1.05, willing: -3, note: `${Math.round(w.phoneScreenMinutes! / 60)}h of phone screen time` });
  } else if (w.phoneScreenMinutes !== null) {
    out.push({ key: 'screen', label: `${(w.phoneScreenMinutes / 60).toFixed(1)}h screen time`, start: 0, drain: 1, willing: 0, note: 'screen time is moderate' });
  }
  return out;
}

/** Applies the signals to the calendar-model battery. */
export function adjustBattery(modelBattery: number, signals: EnergySignals): number {
  let b = modelBattery;
  if (signals.batteryAdjust.target !== null) {
    b = b * (1 - signals.batteryAdjust.weight) + signals.batteryAdjust.target * signals.batteryAdjust.weight;
  }
  b += signals.batteryAdjust.delta;
  return Math.round(Math.max(0, Math.min(100, b)));
}

export function recordEnergy(level: number, source: 'tap' | 'voice'): void {
  const clamped = Math.max(1, Math.min(5, Math.round(level)));
  db.prepare('INSERT INTO energy_checkins (level, source) VALUES (?, ?)').run(clamped, source);
}

export const wellbeingRouter = Router();

wellbeingRouter.get('/', (_req, res) => res.json(getEnergySignals()));

// POST /api/wellbeing/energy { level: 1-5 }
wellbeingRouter.post('/energy', async (req, res) => {
  const level = Number((req.body as { level?: number }).level);
  if (!Number.isFinite(level)) return res.status(400).json({ error: 'level 1-5 required' });
  recordEnergy(level, 'tap');
  const { reactToEnergy } = await import('./assistant/energyReactions.js');
  const followUp = await reactToEnergy(level);
  res.json({ ...getEnergySignals(), followUp: followUp.trim() || null });
});

// POST /api/wellbeing/screen-time { date, categories: { social: { minutes, late } } }
// The extension sends running totals for the day, so this overwrites (idempotent).
wellbeingRouter.post('/screen-time', (req, res) => {
  const { date, categories } = req.body as {
    date?: string;
    categories?: Record<string, { minutes: number; late: number; hours?: Record<string, number> }>;
  };
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !categories) return res.status(400).json({ error: 'date and categories required' });
  const upsert = db.prepare(
    `INSERT INTO screen_time (date, category, minutes, late_minutes, hours) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(date, category) DO UPDATE SET minutes = excluded.minutes, late_minutes = excluded.late_minutes, hours = excluded.hours`
  );
  for (const [category, v] of Object.entries(categories)) {
    if (!['social', 'video', 'news'].includes(category)) continue;
    upsert.run(date, category, Math.max(0, Number(v.minutes) || 0), Math.max(0, Number(v.late) || 0), JSON.stringify(v.hours ?? {}));
  }
  res.json({ ok: true });
});

// ---- wellness import ------------------------------------------------------------------

type WellnessFields = {
  sleep_hours?: number;
  steps?: number;
  active_minutes?: number;
  resting_hr?: number;
  hrv?: number;
  phone_screen_minutes?: number;
  phone_before_bed_minutes?: number;
  medication_taken?: number;
  medication_scheduled?: number;
  cycle_day?: number;
  cycle_length?: number;
};

export function saveWellness(date: string, source: string, f: WellnessFields): void {
  const cols = Object.entries(f).filter(([, v]) => v !== undefined && v !== null && Number.isFinite(Number(v)));
  if (cols.length === 0) return;
  db.prepare('INSERT OR IGNORE INTO wellness_daily (date, source) VALUES (?, ?)').run(date, source);
  db.prepare(`UPDATE wellness_daily SET ${cols.map(([k]) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE date = ? AND source = ?`).run(
    ...cols.map(([, v]) => Number(v)),
    date,
    source
  );
}

/** "2026-12-05 19:00:00 +0100" (Health Auto Export), ISO, or epoch ms -> ISO (UTC). */
function toIso(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString();
  if (typeof v !== 'string' || !v.trim()) return null;
  let t = v.trim();
  const m = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*([+-]\d{2}):?(\d{2})$/);
  if (m) t = `${m[1]}T${m[2]}${m[3]}:${m[4]}`;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Heart readings through the day: heart rate (bpm) and/or HRV (ms). Returns how many were saved. */
export function saveHeartSamples(source: string, samples: { at: unknown; bpm?: unknown; hrv?: unknown }[]): number {
  const put = db.prepare(
    `INSERT INTO heart_samples (at, source, bpm, hrv) VALUES (?, ?, ?, ?)
     ON CONFLICT(at, source) DO UPDATE SET bpm = COALESCE(excluded.bpm, heart_samples.bpm), hrv = COALESCE(excluded.hrv, heart_samples.hrv)`
  );
  let n = 0;
  for (const x of samples) {
    const at = toIso(x.at);
    const bpm = x.bpm === undefined || x.bpm === null || x.bpm === '' ? null : Number(x.bpm);
    const hrv = x.hrv === undefined || x.hrv === null || x.hrv === '' ? null : Number(x.hrv);
    if (!at || ((bpm === null || !Number.isFinite(bpm)) && (hrv === null || !Number.isFinite(hrv)))) continue;
    put.run(at, source, bpm !== null && Number.isFinite(bpm) ? bpm : null, hrv !== null && Number.isFinite(hrv) ? hrv : null);
    n += 1;
  }
  return n;
}

/** Phone screen minutes per local hour of one day ({"21": 25, "22": 40}). */
export function saveScreenHours(date: string, source: string, hours: Record<string, unknown>): void {
  const put = db.prepare(
    `INSERT INTO screen_hours (date, hour, source, minutes) VALUES (?, ?, ?, ?)
     ON CONFLICT(date, hour, source) DO UPDATE SET minutes = excluded.minutes`
  );
  for (const [h, m] of Object.entries(hours ?? {})) {
    const hour = Number(h);
    const minutes = Number(m);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23 && Number.isFinite(minutes) && minutes >= 0) put.run(date, hour, source, Math.min(60, minutes));
  }
}

const SIMPLE_KEYS: Record<string, keyof WellnessFields> = {
  sleepHours: 'sleep_hours',
  sleep_hours: 'sleep_hours',
  steps: 'steps',
  activeMinutes: 'active_minutes',
  active_minutes: 'active_minutes',
  restingHr: 'resting_hr',
  resting_hr: 'resting_hr',
  restingHeartRate: 'resting_hr',
  hrv: 'hrv',
  phoneScreenMinutes: 'phone_screen_minutes',
  screenTimeMinutes: 'phone_screen_minutes',
  phoneBeforeBedMinutes: 'phone_before_bed_minutes',
  screenTimeBeforeBedMinutes: 'phone_before_bed_minutes',
  medicationTaken: 'medication_taken',
  medicationScheduled: 'medication_scheduled',
  cycleDay: 'cycle_day',
  cycleLength: 'cycle_length',
};

/** Health Auto Export (iOS) "REST API" automation format:
 * { data: { metrics: [ { name: "sleep_analysis", data: [ { date, totalSleep|asleep|qty } ] }, ... ] } } */
function importHealthAutoExport(body: { data?: { metrics?: { name: string; units?: string; data?: Record<string, unknown>[] }[] } }): number {
  const byDate: Record<string, WellnessFields & { _hr?: number[]; _hrv?: number[] }> = {};
  // Each heart reading with its time, for "how did that plan feel" estimates.
  const samples: { at: unknown; bpm?: unknown; hrv?: unknown }[] = [];
  for (const metric of body.data?.metrics ?? []) {
    if (metric.name === 'heart_rate') for (const pt of metric.data ?? []) samples.push({ at: pt.date, bpm: pt.Avg ?? pt.avg ?? pt.qty });
    if (metric.name === 'heart_rate_variability') for (const pt of metric.data ?? []) samples.push({ at: pt.date, hrv: pt.qty });
  }
  saveHeartSamples('health_auto_export', samples);
  const day = (d: unknown) => String(d ?? '').slice(0, 10);
  for (const metric of body.data?.metrics ?? []) {
    for (const point of metric.data ?? []) {
      const date = day(point.date ?? point.sleepEnd ?? point.endDate);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const entry = (byDate[date] ??= {});
      const qty = Number(point.qty ?? NaN);
      switch (metric.name) {
        case 'sleep_analysis': {
          let h = Number(point.totalSleep ?? point.asleep ?? point.qty ?? NaN);
          if (metric.units === 'min') h /= 60;
          if (Number.isFinite(h)) entry.sleep_hours = Math.max(entry.sleep_hours ?? 0, h);
          break;
        }
        case 'step_count':
          if (Number.isFinite(qty)) entry.steps = (entry.steps ?? 0) + qty;
          break;
        case 'apple_exercise_time':
          if (Number.isFinite(qty)) entry.active_minutes = (entry.active_minutes ?? 0) + qty;
          break;
        case 'resting_heart_rate':
          if (Number.isFinite(qty)) (entry._hr ??= []).push(qty);
          break;
        case 'heart_rate_variability':
          if (Number.isFinite(qty)) (entry._hrv ??= []).push(qty);
          break;
      }
    }
  }
  const avg = (a?: number[]) => (a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : undefined);
  for (const [date, e] of Object.entries(byDate)) {
    const { _hr, _hrv, ...fields } = e;
    saveWellness(date, 'health_auto_export', { ...fields, resting_hr: avg(_hr), hrv: avg(_hrv) });
  }
  return Object.keys(byDate).length;
}

// POST /api/wellbeing/import — webhook for phone/watch apps. Accepts:
//  - simple:  { "date": "2026-12-05", "sleepHours": 6.5, "steps": 8000, "restingHr": 58, "hrv": 45,
//               "phoneScreenMinutes": 210, "phoneBeforeBedMinutes": 40, "source": "shortcuts" }
//    (or an array of those; date defaults to today)
//  - Health Auto Export's REST format ({ data: { metrics: [...] } })
wellbeingRouter.post('/import', (req, res) => {
  const body = req.body as unknown;
  if (body && typeof body === 'object' && 'data' in (body as object)) {
    return res.json({ ok: true, days: importHealthAutoExport(body as Parameters<typeof importHealthAutoExport>[0]) });
  }
  const items = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
  let days = 0;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const date = typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.date) ? item.date.slice(0, 10) : dateKey(new Date());
    const fields: WellnessFields = {};
    for (const [k, v] of Object.entries(item)) {
      const col = SIMPLE_KEYS[k];
      if (col && v !== null && v !== '' && Number.isFinite(Number(v))) fields[col] = Number(v);
    }
    const source = typeof item.source === 'string' ? item.source.slice(0, 40) : 'import';
    saveWellness(date, source, fields);
    // Readings through the day: "heartRate": [{ "at": "...", "bpm": 88 }], "hrvSamples":
    // [{ "at": "...", "ms": 41 }], or "samples": [{ "at", "bpm", "hrv" }].
    const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
    saveHeartSamples(source, [
      ...list(item.samples).map((x) => ({ at: x.at ?? x.date ?? x.time, bpm: x.bpm, hrv: x.hrv })),
      ...list(item.heartRate).map((x) => ({ at: x.at ?? x.date ?? x.time, bpm: x.bpm ?? x.qty ?? x.value })),
      ...list(item.hrvSamples).map((x) => ({ at: x.at ?? x.date ?? x.time, hrv: x.ms ?? x.hrv ?? x.qty ?? x.value })),
    ]);
    // Phone screen time per hour: "screenTimeByHour": { "21": 25, "22": 40 }.
    if (item.screenTimeByHour && typeof item.screenTimeByHour === 'object') saveScreenHours(date, source, item.screenTimeByHour as Record<string, unknown>);
    days += 1;
  }
  res.json({ ok: true, days });
});

// POST /api/wellbeing/manual { sleepHours?, phoneScreenMinutes?, phoneBeforeBedMinutes? } — typed in the app
wellbeingRouter.post('/manual', (req, res) => {
  const b = req.body as Record<string, unknown>;
  const fields: WellnessFields = {};
  for (const [k, v] of Object.entries(b)) {
    const col = SIMPLE_KEYS[k];
    if (col && v !== null && v !== '' && Number.isFinite(Number(v))) fields[col] = Number(v);
  }
  saveWellness(dateKey(new Date()), 'manual', fields);
  res.json(getEnergySignals());
});

// GET /api/wellbeing/import-info — the phone URL (with token) for Settings. Local only (lanGuard).
wellbeingRouter.get('/import-info', async (_req, res) => {
  const { importToken, lanAddresses } = await import('./lanGuard.js');
  const port = Number(process.env.PORT ?? 4000);
  const token = importToken();
  const hosts = lanAddresses().map((ip) => `http://${ip}:${port}`);
  res.json({
    token,
    urls: hosts.map((h) => `${h}/api/wellbeing/import?token=${token}`),
    siriUrls: hosts.map((h) => `${h}/api/voice/siri?token=${token}`),
  });
});

// ---- demo health data ---------------------------------------------------------------------
// POST /api/wellbeing/demo { scenario: 'rough' | 'normal' | 'great' | 'clear' }
// Fills two weeks of believable history (so "above your normal" has a normal) and a today
// that shows each signal's effect. Stored as source 'demo'; 'clear' removes only that.
const DEMO_TODAY: Record<'rough' | 'normal' | 'great', WellnessFields> = {
  rough: { sleep_hours: 4.8, steps: 1800, resting_hr: 68, hrv: 36, medication_taken: 1, medication_scheduled: 2, cycle_day: 2, cycle_length: 28, phone_screen_minutes: 320, phone_before_bed_minutes: 55 },
  normal: { sleep_hours: 7.2, steps: 6400, resting_hr: 60, hrv: 50, medication_taken: 2, medication_scheduled: 2, cycle_day: 20, cycle_length: 28, phone_screen_minutes: 190, phone_before_bed_minutes: 15 },
  great: { sleep_hours: 8.3, steps: 11200, resting_hr: 57, hrv: 56, medication_taken: 2, medication_scheduled: 2, cycle_day: 11, cycle_length: 28, phone_screen_minutes: 110, phone_before_bed_minutes: 5 },
};

/** Demo readings so "We think this one cost you ~30%" has something to go on: heart rate and
 * HRV every 10 minutes during your plans of the last 3 days (higher for draining ones),
 * evening phone use for two weeks, and a long scroll after the most draining recent plan. */
async function fillDemoSignals(clear: boolean): Promise<void> {
  db.prepare("DELETE FROM heart_samples WHERE source = 'demo'").run();
  db.prepare("DELETE FROM screen_hours WHERE source = 'demo'").run();
  if (clear) return;
  const { predictEventCost, getAttendeeIds } = await import('./scoring/costModel.js');
  const wobble = (i: number, amp: number) => Math.round(Math.sin(i * 2.3) * amp * 10) / 10;
  for (let back = 14; back >= 0; back--) {
    const d = new Date();
    d.setDate(d.getDate() - back);
    const hours: Record<string, number> = {};
    for (let h = 8; h <= 23; h++) {
      if (back === 0 && h > new Date().getHours()) break;
      hours[String(h)] = Math.max(0, Math.round((h >= 20 ? 14 : 6) + wobble(back * 24 + h, 4)));
    }
    saveScreenHours(dateKey(d), 'demo', hours);
  }
  const now = new Date();
  const events = db
    .prepare("SELECT * FROM events WHERE end <= ? AND start >= ? AND source != 'routine' AND activity_type != 'sleep' ORDER BY start")
    .all(now.toISOString(), new Date(now.getTime() - 3 * 86_400_000).toISOString()) as Parameters<typeof predictEventCost>[0][];
  let worst: { end: string; cost: number } | null = null;
  for (const e of events) {
    const cost = predictEventCost(e, getAttendeeIds(e.id)).predictedCost;
    if (!worst || cost > worst.cost) worst = { end: e.end, cost };
    const samples: { at: string; bpm: number; hrv: number }[] = [];
    for (let t = new Date(e.start).getTime(), i = 0; t <= new Date(e.end).getTime(); t += 10 * 60_000, i++) {
      samples.push({
        at: new Date(t).toISOString(),
        bpm: Math.round(60 + Math.max(-4, Math.min(28, cost * 0.45)) + wobble(i + e.id, 3)),
        hrv: Math.round(50 - Math.max(-5, Math.min(22, cost * 0.35)) + wobble(i + e.id * 7, 3)),
      });
    }
    saveHeartSamples('demo', samples);
  }
  if (worst && worst.cost >= 20) {
    const end = new Date(worst.end);
    for (const add of [0, 1]) {
      const h = new Date(end.getTime() + add * 3_600_000);
      if (h > now) break;
      saveScreenHours(dateKey(h), 'demo', { [String(h.getHours())]: 38 });
    }
  }
}

wellbeingRouter.post('/demo', async (req, res) => {
  const scenario = String((req.body as { scenario?: string }).scenario ?? 'normal');
  db.prepare("DELETE FROM wellness_daily WHERE source = 'demo'").run();
  await fillDemoSignals(scenario === 'clear');
  if (scenario !== 'clear') {
    const cycle = Boolean(getPreferences().cycleTracking);
    const picked = DEMO_TODAY[(scenario in DEMO_TODAY ? scenario : 'normal') as keyof typeof DEMO_TODAY];
    const today: WellnessFields = cycle ? picked : { ...picked, cycle_day: undefined, cycle_length: undefined };
    const wobble = (i: number, amp: number) => Math.round(Math.sin(i * 1.7) * amp * 10) / 10;
    for (let i = 14; i >= 1; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const cycleDay = (((picked.cycle_day ?? 1) - 1 - i) % 28 + 28) % 28 + 1;
      saveWellness(dateKey(d), 'demo', {
        sleep_hours: 7.2 + wobble(i, 0.6),
        steps: Math.round(7000 + wobble(i, 2500)),
        resting_hr: 60 + wobble(i, 1.5),
        hrv: 50 + wobble(i, 4),
        medication_taken: 2,
        medication_scheduled: 2,
        cycle_day: cycle ? cycleDay : undefined,
        cycle_length: cycle ? 28 : undefined,
        phone_screen_minutes: Math.round(180 + wobble(i, 40)),
        phone_before_bed_minutes: Math.round(20 + wobble(i, 10)),
      });
    }
    saveWellness(dateKey(new Date()), 'demo', today);
  }
  // Same as the 08:00 auto check-in, so the demo shows the whole chain right away:
  // body data -> battery/drain/willingness -> buffers and fixes.
  if (scenario !== 'clear') {
    const { autoCheckIn } = await import('./assistant/energyReactions.js');
    await autoCheckIn(`checkin-demo-${Date.now()}`).catch(() => false);
  } else {
    const { kickAutopilot } = await import('./autopilot/recovery.js');
    kickAutopilot();
  }
  res.json(getEnergySignals());
});
