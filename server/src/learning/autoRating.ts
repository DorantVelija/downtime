// Learning without asking: what a plan probably cost you, read from what happened around it.
//   - your heart during it: heart rate above your resting rate, HRV below your normal
//     (skipped for workouts and walks, where a high heart rate is just the exercise);
//   - how you texted afterwards: slower than your usual, or short and dry with the people
//     who were there (warm and quick means it went well);
//   - how much you scrolled on your phone in the two hours after, against your usual.
// It starts from the app's prediction and moves it by what these say. Shown as
// "We think this one cost you about 30%. Right?", so confirming is one tap. Nothing is saved
// as a rating until you say yes.
import { db } from '../db/client.js';
import { predictEventCost, getAttendeeIds, type EventRow } from '../scoring/costModel.js';
import { dateKey } from '../routines/materialize.js';

export type EstimateSignal = 'heart' | 'messages' | 'scrolling';

export interface RatingEstimate {
  eventId: number;
  /** Drain in % (negative = it recharged you), rounded to 5. */
  cost: number;
  /** What the rating would store (drain is negative). */
  batteryDelta: number;
  stars: number;
  signals: EstimateSignal[];
  /** Plain words: "your heart rate was 18 bpm above resting during it". */
  reasons: string[];
  /** "We think this one cost you about 30%. Right?" */
  question: string;
}

/** Activities where a high heart rate is the activity itself, not stress. */
const PHYSICAL = new Set(['gym', 'walk', 'nature', 'exercise', 'sport', 'hike']);
const SIGNAL_WAIT_MS = 2 * 3_600_000; // texting and scrolling "after" need a little time

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
/** SQLite's datetime('now') format (UTC), for comparing with created_at columns. */
const sqlUtc = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);

function baseline(field: 'resting_hr' | 'hrv', date: string): number | null {
  const r = db
    .prepare(
      `SELECT AVG(${field}) AS v, COUNT(${field}) AS n FROM wellness_daily
       WHERE date < ? AND date >= date(?, '-14 days') AND ${field} IS NOT NULL`
    )
    .get(date, date) as { v: number | null; n: number };
  if (r.n >= 1 && r.v !== null) return r.v;
  const today = db.prepare(`SELECT AVG(${field}) AS v FROM wellness_daily WHERE date = ? AND ${field} IS NOT NULL`).get(date) as { v: number | null };
  return today.v;
}

function heartDuring(e: EventRow): { adj: number; reasons: string[] } | null {
  const rows = db.prepare('SELECT bpm, hrv FROM heart_samples WHERE at >= ? AND at <= ?').all(e.start, e.end) as { bpm: number | null; hrv: number | null }[];
  const bpms = rows.map((r) => r.bpm).filter((x): x is number => x !== null && Number.isFinite(x));
  const hrvs = rows.map((r) => r.hrv).filter((x): x is number => x !== null && Number.isFinite(x));
  const day = dateKey(new Date(e.start));
  let adj = 0;
  let used = false;
  const reasons: string[] = [];

  const rest = baseline('resting_hr', day);
  if (bpms.length >= 2 && rest && !PHYSICAL.has(e.activity_type)) {
    used = true;
    const up = avg(bpms) - rest;
    adj += clamp((up - 12) * 1.2, -8, 25);
    if (up >= 15) reasons.push(`your heart rate was ${Math.round(up)} bpm above resting during it`);
    else if (up <= 8) reasons.push('your heart rate stayed calm during it');
  }
  const hrvBase = baseline('hrv', day);
  if (hrvs.length >= 1 && hrvBase) {
    used = true;
    const ratio = avg(hrvs) / hrvBase;
    adj += clamp((0.9 - ratio) * 60, -8, 20);
    if (ratio <= 0.8) reasons.push(`your HRV dropped to ${Math.round(ratio * 100)}% of your normal`);
    else if (ratio >= 1.05) reasons.push('your HRV stayed relaxed');
  }
  return used ? { adj, reasons } : null;
}

function firstName(personId: number): string {
  const n = (db.prepare('SELECT display_name FROM people WHERE id = ?').get(personId) as { display_name: string } | undefined)?.display_name ?? 'them';
  return /^[+\d]/.test(n) ? n : n.split(/\s+/)[0];
}

function messagesAfter(e: EventRow, personIds: number[]): { adj: number; stars: number; reasons: string[] } | null {
  const from = sqlUtc(new Date(e.end));
  const to = sqlUtc(new Date(new Date(e.end).getTime() + 4 * 3_600_000));
  let adj = 0;
  let stars = 0;
  let used = false;
  const reasons: string[] = [];

  // Across all chats: replying slower than your own usual after it is a tired sign.
  const ratios = (db
    .prepare('SELECT reply_speed_ratio AS r FROM message_stats WHERE created_at > ? AND created_at <= ? AND reply_speed_ratio IS NOT NULL')
    .all(from, to) as { r: number }[]).map((x) => x.r);
  if (ratios.length >= 2) {
    used = true;
    const m = median(ratios);
    if (m >= 1.4) {
      adj += 8;
      reasons.push(`you replied ${m.toFixed(1)}x slower than usual afterwards`);
    } else if (m <= 0.75) {
      adj -= 5;
      reasons.push('you were quick to reply on WhatsApp afterwards');
    }
  }

  // With the people who were there: warmer than usual, or short and dry.
  for (const pid of personIds) {
    const after = db
      .prepare('SELECT enthusiasm, dry_ratio FROM message_stats WHERE person_id = ? AND created_at > ? AND created_at <= ? ORDER BY id DESC LIMIT 1')
      .get(pid, from, to) as { enthusiasm: number | null; dry_ratio: number | null } | undefined;
    if (!after) continue;
    const base = db
      .prepare(
        `SELECT AVG(enthusiasm) AS en, AVG(dry_ratio) AS dr, COUNT(*) AS n FROM message_stats
         WHERE person_id = ? AND created_at <= ? AND created_at > datetime(?, '-30 days')`
      )
      .get(pid, from, from) as { en: number | null; dr: number | null; n: number };
    if (!base.n) continue;
    used = true;
    if (after.enthusiasm !== null && base.en !== null && after.enthusiasm - base.en >= 0.15) {
      adj -= 5;
      stars += 1;
      reasons.push(`warm messages with ${firstName(pid)} afterwards`);
    } else if (after.dry_ratio !== null && base.dr !== null && after.dry_ratio - base.dr >= 0.2) {
      adj += 5;
      stars -= 1;
      reasons.push(`short replies to ${firstName(pid)} afterwards`);
    }
  }
  if (used && reasons.length === 0) reasons.push('your texting afterwards looked normal');
  return used ? { adj, stars, reasons } : null;
}

/** Minutes on your phone (and, from older data, scroll-heavy sites) in these local hours. */
function screenMinutes(slots: { date: string; hour: number }[]): number | null {
  let total = 0;
  let any = false;
  for (const { date, hour } of slots) {
    const phone = db.prepare('SELECT SUM(minutes) AS m, COUNT(*) AS n FROM screen_hours WHERE date = ? AND hour = ?').get(date, hour) as { m: number | null; n: number };
    const dayRows = db.prepare('SELECT COUNT(*) AS n FROM screen_hours WHERE date = ?').get(date) as { n: number };
    if (dayRows.n > 0) any = true;
    total += phone.m ?? 0;
    for (const r of db.prepare('SELECT hours FROM screen_time WHERE date = ?').all(date) as { hours: string }[]) {
      any = true;
      try {
        total += Number((JSON.parse(r.hours || '{}') as Record<string, number>)[String(hour)] ?? 0);
      } catch {
        /* bad row */
      }
    }
  }
  return any ? total : null;
}

function hoursAfter(end: Date, dayOffset = 0): { date: string; hour: number }[] {
  return [0, 1].map((i) => {
    const d = new Date(end.getTime() + i * 3_600_000);
    d.setDate(d.getDate() - dayOffset);
    return { date: dateKey(d), hour: d.getHours() };
  });
}

function scrollingAfter(e: EventRow): { adj: number; reasons: string[] } | null {
  const end = new Date(e.end);
  const mins = screenMinutes(hoursAfter(end));
  if (mins === null) return null;
  const history: number[] = [];
  for (let back = 1; back <= 14; back++) {
    const m = screenMinutes(hoursAfter(end, back));
    if (m !== null) history.push(m);
  }
  const m = Math.round(mins);
  if (history.length >= 3) {
    const usual = Math.round(avg(history));
    if (m >= Math.max(30, usual * 1.5 + 10)) return { adj: 8, reasons: [`you scrolled ${m} min right after (usually ~${usual})`] };
    if (usual >= 20 && m <= usual * 0.5) return { adj: -3, reasons: ['you barely picked up your phone afterwards'] };
    return { adj: 0, reasons: [] };
  }
  if (m >= 45) return { adj: 6, reasons: [`you scrolled ${m} min right after`] };
  return { adj: 0, reasons: [] };
}

/** Our guess for a past, unrated plan, or null when there's nothing to go on. */
export function estimateRating(eventId: number): RatingEstimate | null {
  const e = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as EventRow | undefined;
  if (!e || new Date(e.end).getTime() > Date.now()) return null;
  const personIds = getAttendeeIds(e.id);
  const heart = heartDuring(e);
  const msgs = messagesAfter(e, personIds);
  const scroll = scrollingAfter(e);
  if (!heart && !msgs && !scroll) return null;

  const prior = predictEventCost(e, personIds).predictedCost;
  const raw = prior + (heart?.adj ?? 0) + (msgs?.adj ?? 0) + (scroll?.adj ?? 0);
  const cost = clamp(Math.round(raw / 5) * 5, -30, 50);
  const stars = clamp((cost >= 40 ? 2 : cost > -5 ? 3 : 4) + (msgs?.stars ?? 0), 1, 5);
  const signals: EstimateSignal[] = [];
  if (heart) signals.push('heart');
  if (msgs) signals.push('messages');
  if (scroll) signals.push('scrolling');
  const question =
    cost > 0
      ? `We think this one cost you about ${cost}%. Right?`
      : cost < 0
        ? `We think this one gave you about ${-cost}% back. Right?`
        : "We think this one didn't cost you much. Right?";
  return {
    eventId,
    cost,
    batteryDelta: -cost,
    stars,
    signals,
    reasons: [...(heart?.reasons ?? []), ...(msgs?.reasons ?? []), ...(scroll?.reasons ?? [])],
    question,
  };
}

/** "Right?" plus why, for a notification body. */
export function estimateText(est: RatingEstimate): string {
  if (!est.reasons.length) return `${est.question} (From your ${joinWords(est.signals.map(signalWord))}.)`;
  const why = est.reasons.join(', ');
  return `${est.question} (${why.charAt(0).toUpperCase()}${why.slice(1)}.)`;
}

const signalWord = (s: EstimateSignal) => (s === 'heart' ? 'heart data' : s === 'messages' ? 'messages afterwards' : 'screen time afterwards');
const joinWords = (a: string[]) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** Signals that may still come in: texting and scrolling after a plan, or heart data that
 * syncs later. When any of these sources has been active lately, the "how was it?" nudge
 * waits up to two hours after the plan so it can come with an estimate. */
export function worthWaiting(e: { start: string; end: string }): boolean {
  if (Date.now() - new Date(e.end).getTime() >= SIGNAL_WAIT_MS) return false;
  const since = new Date(Date.now() - 3 * 86_400_000);
  const recent =
    db.prepare('SELECT 1 FROM heart_samples WHERE at >= ? LIMIT 1').get(since.toISOString()) ||
    db.prepare('SELECT 1 FROM message_stats WHERE created_at >= ? LIMIT 1').get(sqlUtc(since)) ||
    db.prepare('SELECT 1 FROM screen_hours WHERE date >= ? LIMIT 1').get(dateKey(since));
  return Boolean(recent);
}
