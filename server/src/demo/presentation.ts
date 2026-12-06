// Presentation demo data: six weeks of believable history plus a full calendar for today and
// this week (nothing overlapping), so every automation has something to do:
//   - People with learned traits: Lena and Ardit (chargers, not seen for weeks), Marko
//     (stressful classmate), Besart (parties that drain you), Sara, Ana, Dorant, Mom, Jovan,
//     Petar. Chat numbers and rated plans are behind each trait.
//   - Log: rated history, and two unrated plans with heart data during them and texting /
//     scrolling after, so "We think this one cost you about 50%. Right?" shows up.
//   - Body: two weeks of sleep / heart / HRV / steps, and today's values.
//   - Recharge learning: past recovery blocks (walks vs shows) with next-day HRV and
//     check-ins, so "a walk outside works best for you".
//   - This week: uni Mon–Fri 9–11 (a routine, on Google as one repeating event), a heavy
//     today, Tuesday and Thursday overbooked with plans that can move (Fix my week), recharge
//     time after Marko (a walk that becomes an indoor idea because of simulated rain), a
//     cancelled brunch to bring back, and a green Saturday for a charger ("Time to see Lena?").
// Everything is marked (events/people/parked_plans/routines.demo, source 'demo'); "Clear demo
// data" removes exactly that (also from Google Calendar) and puts your recharge settings and
// learned activity costs back. Demo people are never linked to a WhatsApp chat and never get a
// real message (assistant/invites.ts); only a teammate's chat you give as the friend is real.
// resetToDemo() first wipes everything else too (with a backup), for a clean presentation.
import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';
import { db } from '../db/client.js';
import { dateKey, materializeRoutines } from '../routines/materialize.js';
import { nextFreeSlot, findOverlap } from '../events/overlap.js';
import { refreshAutoTraits } from '../people/traits.js';
import { recomputeActivityBaseCost, recomputePersonScore } from '../scoring/personScores.js';
import { applyRating } from '../routes/ratings.js';
import { saveWellness, saveHeartSamples, saveScreenHours } from '../wellbeing.js';
import { learnRecoveryMethods, methodLabel, METHODS } from '../learning/recoveryMethods.js';
import { runAutopilot, kickAutopilot } from '../autopilot/recovery.js';
import { getAutopilotSettings, saveAutopilotSettings } from '../autopilot/settings.js';
import { planFixes } from '../assistant/fixWeek.js';
import { dayWord } from '../assistant/planner.js';
import { notify } from '../notifications.js';
import { runNudges } from '../scheduler/postEventPrompts.js';
import { getPreferences } from '../routes/preferences.js';
import { isGoogleConnected, getAuthenticatedClient } from '../calendar/googleClient.js';
import { deleteEventFromGoogle, deleteBlocksOnGoogleForEvent, syncGoogleCalendar } from '../calendar/sync.js';
import { pushRoutine, removeRoutineFromGoogle } from '../calendar/routineSync.js';

interface DemoState {
  loadedAt: string;
  noteMark: number;
  recoveryMethods: string[] | null;
  baseCosts: { activity_type: string; base_cost: number; n_events: number }[];
  friend: string;
  /** The friend's person id when it's a real chat (kept on Clear, its scores re-learned). */
  friendId?: number;
  /** The autopilot's "drain that gets recharge time" before the demo (it uses a lower one). */
  costThreshold?: number;
  rain: boolean;
}

export function demoState(): DemoState | null {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'demo_state'").get() as { value: string } | undefined;
  try {
    return row ? (JSON.parse(row.value) as DemoState) : null;
  } catch {
    return null;
  }
}
const setSetting = (key: string, value: string) =>
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

const H = 3_600_000;
/** Local time `daysAgo` days back (negative = ahead) at h:m. */
function at(daysAgo: number, h: number, m = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, m, 0, 0);
  return d;
}
const sqlUtc = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);
const wobble = (i: number, amp: number) => Math.round(Math.sin(i * 1.9) * amp * 10) / 10;

function addPerson(name: string, relationship = 'private'): number {
  return Number(db.prepare('INSERT INTO people (display_name, relationship, demo) VALUES (?, ?, 1)').run(name, relationship).lastInsertRowid);
}

interface NewEvent {
  title: string;
  start: Date;
  end: Date;
  type: string;
  group?: number;
  people?: number[];
  mandatory?: boolean;
  work?: boolean;
}
function addEvent(e: NewEvent): number {
  const id = Number(
    db
      .prepare(
        'INSERT INTO events (title, start, end, activity_type, group_size, is_work, source, mandatory, demo, prompt_dismissed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0)'
      )
      .run(e.title, e.start.toISOString(), e.end.toISOString(), e.type, e.group ?? (e.people?.length ?? 0) + 1, e.work ? 1 : 0, 'manual', e.mandatory ? 1 : 0)
      .lastInsertRowid
  );
  for (const p of e.people ?? []) db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)').run(id, p);
  return id;
}

/** A plan this week at the wanted time, or the next free time that day (never overlapping). */
function plan(e: Omit<NewEvent, 'start' | 'end'> & { day: number; h: number; m?: number; minutes: number }): number | null {
  const start = at(-e.day, e.h, e.m ?? 0);
  const s = start.toISOString();
  const en = new Date(start.getTime() + e.minutes * 60_000).toISOString();
  let slot: { start: string; end: string } | null = { start: s, end: en };
  if (findOverlap(s, en)) slot = nextFreeSlot(s, en);
  if (!slot || dateKey(new Date(slot.start)) !== dateKey(start)) return null;
  return addEvent({ ...e, start: new Date(slot.start), end: new Date(slot.end) });
}

function chatSnapshot(personId: number, when: Date, s: Partial<Record<string, number>>): void {
  db.prepare(
    `INSERT INTO message_stats (person_id, date, source, msgs_in, msgs_out, median_reply_min, initiated, avg_len_ratio, dry_ratio, enthusiasm,
       sentiment, reply_speed_ratio, their_stress, their_warmth, their_requests, their_reply_min, created_at)
     VALUES (?, ?, 'whatsapp', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    personId,
    dateKey(when),
    s.msgs_in ?? 20,
    s.msgs_out ?? 20,
    s.median_reply_min ?? 12,
    s.initiated ?? 0.5,
    s.avg_len_ratio ?? 1,
    s.dry_ratio ?? 0.2,
    s.enthusiasm ?? 0.3,
    s.sentiment ?? 0.2,
    s.reply_speed_ratio ?? 1,
    s.their_stress ?? 0.05,
    s.their_warmth ?? 0.2,
    s.their_requests ?? 0.15,
    s.their_reply_min ?? 20,
    sqlUtc(when)
  );
}

function heartDuring(start: Date, end: Date, bpm: number, hrv: number, seed: number): void {
  const samples: { at: string; bpm: number; hrv: number }[] = [];
  for (let t = start.getTime(), i = 0; t <= end.getTime(); t += 10 * 60_000, i++) {
    samples.push({ at: new Date(t).toISOString(), bpm: Math.round(bpm + wobble(i + seed, 3)), hrv: Math.round(hrv + wobble(i * 3 + seed, 3)) });
  }
  saveHeartSamples('demo', samples);
}

export async function loadDemo(opts: { friend?: string; rain?: boolean } = {}): Promise<{ ok: true; message: string }> {
  if (demoState()) await clearDemo({ kick: false });
  const prefs = getPreferences();
  const state: DemoState = {
    loadedAt: new Date().toISOString(),
    noteMark: (db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM notifications').get() as { m: number }).m,
    recoveryMethods: prefs.recoveryMethods ?? null,
    baseCosts: db.prepare('SELECT activity_type, base_cost, n_events FROM activity_base_costs').all() as DemoState['baseCosts'],
    costThreshold: getAutopilotSettings().costThreshold,
    friend: '',
    rain: opts.rain !== false,
  };

  // ---- people
  const lena = addPerson('Lena');
  const ardit = addPerson('Ardit');
  const marko = addPerson('Marko');
  const besart = addPerson('Besart');
  const ana = addPerson('Ana');
  const dorant = addPerson('Dorant');
  const mom = addPerson('Mom', 'family');
  const jovan = addPerson('Jovan', 'work');
  const petar = addPerson('Petar', 'work');
  let sara = addPerson('Sara');
  const chat = (opts.friend ?? '').trim();
  if (chat) {
    // A teammate's real chat plays the friend: they get real messages (after you confirm).
    db.prepare('DELETE FROM people WHERE id = ?').run(sara);
    const known = (db.prepare("SELECT person_id AS id FROM person_identities WHERE source = 'whatsapp' AND handle = ?").get(chat) ??
      db.prepare('SELECT id FROM people WHERE lower(display_name) = lower(?) AND demo = 0 LIMIT 1').get(chat)) as { id: number } | undefined;
    sara = known?.id ?? addPerson(chat);
    if (!known) db.prepare("INSERT OR IGNORE INTO person_identities (person_id, source, handle) VALUES (?, 'whatsapp', ?)").run(sara, chat);
  }
  state.friend = (db.prepare('SELECT display_name FROM people WHERE id = ?').get(sara) as { display_name: string }).display_name;
  if (chat) state.friendId = sara;
  // "Sara", or a whole phone number ("+389 71 567 191"), never just its first part.
  const friendName = /^[+\d]/.test(state.friend) ? state.friend : state.friend.split(/\s+/)[0];
  setSetting('demo_state', JSON.stringify(state)); // from here on, Clear can undo everything
  // Recharge time after anything that costs 25% or more (instead of 40%): the autopilot adds
  // a lot more, so switching it on shows plenty. Clear puts the old value back.
  saveAutopilotSettings({ costThreshold: 25 });

  // Chats (numbers only): Lena/Ardit warm and eager, Marko tense and demanding, Besart dry.
  for (const back of [20, 13, 6]) {
    chatSnapshot(lena, at(back, 18), { msgs_in: 34, msgs_out: 38, enthusiasm: 0.55, dry_ratio: 0.08, their_warmth: 0.4, reply_speed_ratio: 0.7, sentiment: 0.5 });
    chatSnapshot(ardit, at(back, 18, 10), { msgs_in: 18, msgs_out: 22, enthusiasm: 0.5, dry_ratio: 0.1, their_warmth: 0.35, reply_speed_ratio: 0.8, sentiment: 0.45 });
    chatSnapshot(marko, at(back, 18, 20), { msgs_in: 41, msgs_out: 19, initiated: 0.2, dry_ratio: 0.5, enthusiasm: 0.1, their_stress: 0.3, their_requests: 0.45, reply_speed_ratio: 1.3, sentiment: -0.1 });
    chatSnapshot(besart, at(back, 18, 30), { msgs_in: 25, msgs_out: 12, initiated: 0.3, dry_ratio: 0.4, enthusiasm: 0.15, their_requests: 0.3, reply_speed_ratio: 1.4 });
    if (!chat) chatSnapshot(sara, at(back, 18, 40), { msgs_in: 22, msgs_out: 21, enthusiasm: 0.35, their_warmth: 0.25 });
    chatSnapshot(ana, at(back, 18, 50), { msgs_in: 15, msgs_out: 16, enthusiasm: 0.3, their_warmth: 0.25 });
    chatSnapshot(dorant, at(back, 19), { msgs_in: 12, msgs_out: 10, enthusiasm: 0.25 });
    chatSnapshot(mom, at(back, 19, 10), { msgs_in: 30, msgs_out: 14, initiated: 0.3, enthusiasm: 0.3, their_warmth: 0.5 });
    // Jovan (internship lead) starts most chats, usually with asks: "demanding".
    chatSnapshot(jovan, at(back, 19, 20), { msgs_in: 28, msgs_out: 11, initiated: 0.15, their_requests: 0.55, dry_ratio: 0.3, enthusiasm: 0.15, their_stress: 0.1 });
  }

  // ---- history: rated plans (they teach the model who and what drains you)
  type Past = [title: string, daysAgo: number, startH: number, hours: number, group: number, type: string, people: number[], delta: number, stars: number, tags: string[], work?: boolean];
  const rated: Past[] = [
    ['Bowling with Ardit', 45, 18, 2, 4, 'hobby', [ardit], 12, 5, ['fun']],
    ['Hike with Lena', 49, 10, 3, 2, 'walk', [lena], 12, 5, ['outdoors', 'fun']],
    ['Board games with Lena', 42, 19, 3, 3, 'hobby', [lena], 10, 5, ['cozy', 'fun']],
    ['Climbing with Ardit', 38, 17, 2, 2, 'gym', [ardit], 11, 5, ['fun']],
    ['Coffee with Lena', 35, 16, 1.5, 2, 'coffee', [lena], 14, 5, ['calm', 'fun']],
    ['Dinner with Ardit', 31, 19, 2, 2, 'dinner', [ardit], 9, 5, ['relaxing']],
    ['Walk with Lena', 28, 17, 1.5, 2, 'walk', [lena], 12, 5, ['outdoors']],
    ['Football night with Besart', 22, 20, 3, 10, 'party', [besart], -30, 3, ['loud']],
    ['Coffee with Ardit', 24, 11, 1, 2, 'coffee', [ardit], 8, 5, ['calm']],
    ['Dinner at Dorant’s', 18, 19, 3, 6, 'dinner', [dorant, ana], -22, 4, ['fun', 'late']],
    ['Project meeting with Marko', 16, 14, 2, 2, 'meeting', [marko], -32, 2, ['stressful']],
    ['Lunch with Ana', 15, 12, 1, 2, 'lunch', [ana], -6, 4, ['nice']],
    ['Internship 1:1 with Jovan', 14, 10, 1, 2, 'meeting', [jovan], -20, 3, ['tense'], true],
    ['Lecture', 13, 9, 2, 40, 'uni', [], -15, 3, []],
    ['Birthday party at Besart’s', 12, 21, 4, 15, 'party', [besart], -45, 3, ['loud', 'late']],
    ['Gym session', 10, 7, 1, 1, 'gym', [], 6, 4, []],
    ['Project meeting with Marko', 9, 14, 2, 2, 'meeting', [marko, petar], -28, 2, ['stressful']],
    ['Lunch with Sara', 8, 12.5, 1, 2, 'lunch', [sara], -8, 4, ['nice']],
    ['Internship 1:1 with Jovan', 7, 13, 1, 2, 'meeting', [jovan], -18, 3, [], true],
    ['Family lunch with Mom', 6, 13, 2, 5, 'family', [mom], -15, 4, []],
    ['Lecture', 6, 9, 2, 40, 'uni', [], -12, 3, []],
    ['Study group with Marko', 5, 17, 3, 3, 'uni', [marko, sara], -35, 2, ['tiring']],
    ['Movie night with Sara', 4, 20, 2.5, 2, 'hobby', [sara], 5, 4, ['relaxing']],
    ['Lecture', 3, 9, 2, 40, 'uni', [], -18, 3, []],
    ['Gym session', 3, 17, 1, 1, 'gym', [], 5, 4, []],
    ['Team call', 2, 10, 1, 4, 'call', [petar, marko], -12, 3, [], true],
  ];
  // Your survey answers tilt this history, so a new account's week follows what you said:
  // things you enjoy cost less, things that drain you cost more, and so on.
  const fav = new Set<string>(prefs.favoriteActivities ?? []);
  const least = new Set<string>(prefs.leastFavoriteActivities ?? []);
  const tilt = (type: string, group: number): number => {
    let t = 0;
    if (fav.has(type)) t += 10;
    if (least.has(type)) t -= 12;
    if (group >= 3 && prefs.socialEnergy === 'energized') t += 8;
    if (group >= 3 && prefs.socialEnergy === 'drained') t -= 8;
    if (group >= 6 && prefs.preferredGroupSize === 'small') t -= 8;
    if (group >= 6 && prefs.preferredGroupSize === 'large') t += 10;
    if (type === 'party' && prefs.outVsIn === 'in') t -= 6;
    if (type === 'party' && prefs.outVsIn === 'out') t += 6;
    return t;
  };
  const ids: Record<string, number> = {};
  for (const [title, back, h, hours, group, type, people, baseDelta, baseStars, tags, work] of rated) {
    const t = tilt(type, group);
    const delta = Math.max(-50, Math.min(30, baseDelta + t)); // the ratings table's range
    const stars = t === 0 ? baseStars : delta >= 5 ? 5 : delta >= -10 ? 4 : delta >= -25 ? 3 : 2;
    const start = at(back, Math.floor(h), Math.round((h % 1) * 60));
    const id = addEvent({ title, start, end: new Date(start.getTime() + hours * H), type, group, people, work });
    applyRating(id, { stars, batteryDelta: delta, tags });
    ids[`${title}-${back}`] = id;
  }

  // ---- unrated, with signals: what the app guesses ("We think ~50%. Right?")
  // Yesterday's group project (stressful) and study session (calm).
  const projStart = at(1, 10);
  const projEnd = at(1, 12);
  addEvent({ title: 'Group project with Marko', start: projStart, end: projEnd, type: 'meeting', people: [marko, petar] });
  heartDuring(projStart, projEnd, 88, 33, 3);
  const after = new Date(projEnd.getTime() + 40 * 60_000);
  chatSnapshot(marko, after, { dry_ratio: 0.8, enthusiasm: 0.05, reply_speed_ratio: 1.8, their_stress: 0.3, their_requests: 0.45, initiated: 0.2 });
  chatSnapshot(lena, new Date(after.getTime() + 20 * 60_000), { reply_speed_ratio: 1.6, enthusiasm: 0.5, their_warmth: 0.4 });
  addEvent({ title: `Study session with ${friendName}`, start: at(1, 14), end: at(1, 17), type: 'uni', people: [sara] });
  heartDuring(at(1, 14), at(1, 17), 64, 55, 7);

  // ---- body: two weeks of sleep/heart/HRV, phone use per hour (your "usual")
  db.prepare("DELETE FROM wellness_daily WHERE source = 'demo'").run();
  for (let back = 14; back >= 1; back--) {
    saveWellness(dateKey(at(back, 12)), 'demo', {
      sleep_hours: 7.3 + wobble(back, 0.6),
      steps: Math.round(7200 + wobble(back, 2400)),
      resting_hr: 60 + wobble(back, 1.5),
      hrv: 50 + wobble(back, 3),
      phone_screen_minutes: Math.round(170 + wobble(back, 35)),
      phone_before_bed_minutes: Math.round(18 + wobble(back, 8)),
    });
  }
  saveWellness(dateKey(new Date()), 'demo', { sleep_hours: 7.5, steps: 5200, resting_hr: 60, hrv: 52, phone_screen_minutes: 120, phone_before_bed_minutes: 15 });
  for (let back = 14; back >= 0; back--) {
    const hours: Record<string, number> = {};
    for (let h = 7; h <= 23; h++) {
      if (back === 0 && h > new Date().getHours()) break;
      hours[String(h)] = Math.max(0, Math.round((h >= 20 ? 16 : 7) + wobble(back * 24 + h, 4)));
    }
    saveScreenHours(dateKey(at(back, 12)), 'demo', hours);
  }
  // A long scroll right after the group project.
  for (const add of [0, 1]) {
    const h = new Date(projEnd.getTime() + add * H);
    if (h.getTime() < Date.now()) saveScreenHours(dateKey(h), 'demo', { [String(h.getHours())]: 42 });
  }

  // ---- recharge learning: past blocks with the ways YOU said you recharge (the survey), and
  // how you were after. The more active / outdoor one of them comes out on top.
  const chosen = prefs.recoveryMethods?.length ? prefs.recoveryMethods : ['alone_time', 'screen_time'];
  if (!prefs.recoveryMethods?.length) db.prepare('UPDATE users SET preferences = ? WHERE id = 1').run(JSON.stringify({ ...prefs, recoveryMethods: chosen }));
  const RANK = ['nature', 'exercise', 'alone_time', 'creative', 'sleep', 'screen_time'];
  const rankOf = (m: string) => (RANK.indexOf(m) < 0 ? 99 : RANK.indexOf(m));
  const sortedMethods = [...chosen].sort((a, b) => rankOf(a) - rankOf(b));
  const good = sortedMethods[0];
  const meh = sortedMethods[sortedMethods.length - 1];
  const outdoor = chosen.find((m) => METHODS[m]?.outdoor) ?? null;
  const blocks: [string, string, number, number][] = [
    // after event key, method, next-day HRV, check-in level after
    ['Project meeting with Marko-16', good, 61, 4],
    ['Birthday party at Besart’s-12', meh, 45, 2],
    ['Project meeting with Marko-9', good, 59, 5],
    ['Family lunch with Mom-6', meh, 46, 3],
    ['Study group with Marko-5', good, 60, 4],
    ['Team call-2', meh, 44, 2],
  ];
  for (const [key, method, hrv, level] of blocks) {
    const ev = db.prepare('SELECT id, end FROM events WHERE id = ?').get(ids[key]) as { id: number; end: string };
    const start = new Date(ev.end);
    const end = new Date(start.getTime() + H);
    db.prepare(
      `INSERT INTO recovery_blocks (after_event_id, start, end, status, origin, overridden, reason, kind, method)
       VALUES (?, ?, ?, 'accepted', 'auto', 0, ?, 'after_event', ?)`
    ).run(ev.id, start.toISOString(), end.toISOString(), `Recharge idea: ${methodLabel(method)}.`, method);
    const next = new Date(start);
    next.setDate(next.getDate() + 1);
    saveWellness(dateKey(next), 'demo', { hrv });
    db.prepare("INSERT INTO energy_checkins (level, source, created_at) VALUES (?, 'demo', ?)").run(level, sqlUtc(new Date(end.getTime() + 3 * H)));
  }
  learnRecoveryMethods(true);

  // ---- this week: uni Mon–Fri 9–11 as a routine (one repeating event on Google)
  const routineId = Number(
    db
      .prepare(
        `INSERT INTO routines (title, activity_type, days_of_week, start_time, duration_hours, mandatory, is_work, demo)
         VALUES ('University', 'uni', 'mon,tue,wed,thu,fri', '09:00', 2, 1, 0, 1)`
      )
      .run().lastInsertRowid
  );
  materializeRoutines(new Date(), new Date(Date.now() + 30 * 86_400_000));

  // Today (Sunday-style): the rest of the day is full.
  const coffeeAt = new Date(Math.max(at(0, 15).getTime(), Math.ceil((Date.now() + H) / (30 * 60_000)) * 30 * 60_000));
  if (coffeeAt.getHours() < 18) addEvent({ title: 'Coffee with Ana', start: coffeeAt, end: new Date(coffeeAt.getTime() + H), type: 'coffee', people: [ana] });
  plan({ title: 'Meal prep', day: 0, h: 17, m: 15, minutes: 45, type: 'errands' });
  plan({ title: 'Dinner at Dorant’s', day: 0, h: 19, minutes: 150, type: 'dinner', group: 5, people: [dorant, besart] });

  // The week. Days are counted from today; Saturday-like days are kept light on purpose (Fix
  // my week moves things there). Short plans with Marko (stressful for you) each get recharge
  // time from the autopilot, and plans with Lena and Ardit give energy back, so switching the
  // autopilot on visibly adds a lot without every day going red.
  const dayOf = (n: number) => at(-n, 12).getDay(); // 0 = Sunday
  for (let n = 1; n <= 6; n++) {
    const wd = dayOf(n);
    if (wd === 1) {
      const meeting = plan({ title: 'Project meeting with Marko', day: n, h: 12, minutes: 90, type: 'meeting', people: [marko] });
      plan({ title: 'Coffee with Lena', day: n, h: 15, minutes: 60, type: 'coffee', people: [lena] });
      plan({ title: 'Gym session', day: n, h: 17, minutes: 60, type: 'gym' });
      plan({ title: 'Call with Mom', day: n, h: 19, m: 30, minutes: 30, type: 'call', people: [mom] });
      // Its recharge time, planned with your outdoor idea if you picked one (rain then changes it).
      if (meeting) {
        const m = outdoor ?? good;
        const ev = db.prepare('SELECT end FROM events WHERE id = ?').get(meeting) as { end: string };
        db.prepare(
          `INSERT INTO recovery_blocks (after_event_id, start, end, status, origin, overridden, reason, kind, method)
           VALUES (?, ?, ?, 'accepted', 'auto', 0, ?, 'after_event', ?)`
        ).run(meeting, ev.end, new Date(Date.parse(ev.end) + H).toISOString(), `Marko tends to be stressful for you. Recharge idea: ${methodLabel(m)}.`, m);
      }
    } else if (wd === 2) {
      plan({ title: 'Hackathon prep with Petar', day: n, h: 13, minutes: 90, type: 'uni', group: 3, people: [petar], mandatory: true });
      plan({ title: `Drinks with ${friendName}`, day: n, h: 20, m: 30, minutes: 150, type: 'drinks', people: [sara] });
    } else if (wd === 3) {
      plan({ title: 'Lunch with Lena', day: n, h: 12, m: 30, minutes: 60, type: 'lunch', people: [lena] });
      plan({ title: 'Dentist', day: n, h: 15, minutes: 45, type: 'errands', mandatory: true });
      plan({ title: 'Yoga class', day: n, h: 18, m: 30, minutes: 60, type: 'gym', group: 12 });
    } else if (wd === 4) {
      plan({ title: 'Internship 1:1 with Jovan', day: n, h: 11, m: 30, minutes: 60, type: 'meeting', people: [jovan], mandatory: true, work: true });
      plan({ title: 'Volunteering at the shelter', day: n, h: 14, minutes: 90, type: 'volunteering', group: 6 });
      // With a real chat as the friend, it's their party and only they're on it (Cancel & tell
      // reaches just that one real person).
      if (chat) plan({ title: 'Birthday party', day: n, h: 20, minutes: 210, type: 'party', group: 20, people: [sara] });
      else plan({ title: 'Party at Besart\u2019s', day: n, h: 20, minutes: 210, type: 'party', group: 20, people: [besart, ana] });
    } else if (wd === 5) {
      plan({ title: 'Groceries', day: n, h: 17, minutes: 45, type: 'errands' });
      plan({ title: 'Bowling with Ardit', day: n, h: 19, m: 30, minutes: 120, type: 'hobby', group: 4, people: [ardit] });
    } else if (wd === 6) {
      plan({ title: 'Morning run', day: n, h: 9, minutes: 45, type: 'gym' });
    }
  }

  // A brunch you cancelled last weekend, waiting to come back.
  db.prepare(
    `INSERT INTO parked_plans (title, activity_type, original_start, duration_min, group_size, is_work, person_ids, reason, demo)
     VALUES (?, 'lunch', ?, 120, 2, 0, ?, 'Cancelled to protect your energy', 1)`
  ).run(`Brunch with ${friendName}`, at(7, 11).toISOString(), JSON.stringify([sara]));

  // Simulated rain only matters if you picked something outdoors in the survey.
  if (state.rain && outdoor) setSetting('demo_rain', String(Date.now() + 48 * H));
  for (const id of [lena, ardit, marko, besart, ana, dorant, mom, jovan, petar, sara]) refreshAutoTraits(id);

  // ---- let the automations run on it, like they would on their own
  await pushRoutine(routineId).catch((err) => console.warn('[demo] routine to Google failed:', err instanceof Error ? err.message : err));
  await runAutopilot().catch(() => undefined); // let a run already going finish first
  await runAutopilot(); // recharge blocks, protected evenings, rain swap
  const { suggestChargers, suggestRestores } = await import('../assistant/chargers.js');
  suggestChargers(2); // "Time to see Lena?", "Time to see Ardit?"
  suggestRestores(1); // "Bring back Brunch with …?" with the message
  const fix = planFixes();
  if (fix.proposals.some((p) => p.canApply)) {
    notify('suggestion', `${fix.redBefore.map(dayWord).join(', ')} ${fix.redBefore.length === 1 ? 'is' : 'are'} overbooked`, `${fix.message} Tap Review to see each change and its impact.`, {
      dedupeKey: `fixweek-demo-${Date.now()}`,
      action: { type: 'fix_week' },
    });
  }
  runNudges(); // "How was Group project with Marko? We think this one cost you about 50%. Right?" (yesterday)
  return {
    ok: true,
    message: `Demo loaded: 10 people${chat ? ` (${state.friend} is your real chat)` : ''}, ${rated.length} rated plans, 2 to confirm, body data, recharge history, uni Mon–Fri and a full week. Check your notifications.`,
  };
}

export async function clearDemo(opts: { kick?: boolean } = {}): Promise<{ ok: true; message: string }> {
  // No sync while the demo plans go: a plan with a real chat (the friend) seen as freshly
  // deleted on Google would text them that it's cancelled.
  setSetting('sync_paused_until', String(Date.now() + 10 * 60_000));
  try {
    return await clearDemoNow(opts);
  } finally {
    db.prepare("DELETE FROM app_settings WHERE key = 'sync_paused_until'").run();
  }
}

async function clearDemoNow(opts: { kick?: boolean }): Promise<{ ok: true; message: string }> {
  const state = demoState();
  const events = db.prepare('SELECT id, calendar_id FROM events WHERE demo = 1').all() as { id: number; calendar_id: string | null }[];
  const routines = db.prepare('SELECT id FROM routines WHERE demo = 1').all() as { id: number }[];
  const google = isGoogleConnected();
  for (const e of events) {
    if (google) {
      await deleteBlocksOnGoogleForEvent(e.id).catch(() => undefined);
      if (e.calendar_id) await deleteEventFromGoogle(e.calendar_id).catch(() => undefined);
    }
  }
  for (const r of routines) {
    if (google) await removeRoutineFromGoogle(r.id).catch(() => undefined);
    db.prepare('DELETE FROM events WHERE routine_id = ?').run(r.id);
    db.prepare('DELETE FROM routine_skips WHERE routine_id = ?').run(r.id);
    db.prepare('DELETE FROM routines WHERE id = ?').run(r.id);
  }
  db.prepare('DELETE FROM events WHERE demo = 1').run();
  db.prepare('DELETE FROM people WHERE demo = 1').run();
  db.prepare('DELETE FROM parked_plans WHERE demo = 1').run();
  db.prepare("DELETE FROM wellness_daily WHERE source = 'demo'").run();
  db.prepare("DELETE FROM heart_samples WHERE source = 'demo'").run();
  db.prepare("DELETE FROM screen_hours WHERE source = 'demo'").run();
  db.prepare("DELETE FROM energy_checkins WHERE source = 'demo'").run();
  db.prepare("DELETE FROM app_settings WHERE key IN ('demo_rain', 'demo_state', 'energy_mood')").run();
  if (state) {
    db.prepare('DELETE FROM notifications WHERE id > ?').run(state.noteMark);
    const prefs = getPreferences();
    if (state.recoveryMethods) prefs.recoveryMethods = state.recoveryMethods;
    else delete prefs.recoveryMethods;
    db.prepare('UPDATE users SET preferences = ? WHERE id = 1').run(JSON.stringify(prefs));
    // Learned activity costs as they were, then re-learned from any real ratings since.
    db.prepare('DELETE FROM activity_base_costs').run();
    const put = db.prepare('INSERT INTO activity_base_costs (activity_type, base_cost, n_events) VALUES (?, ?, ?)');
    for (const b of state.baseCosts) put.run(b.activity_type, b.base_cost, b.n_events);
    if (state.costThreshold) saveAutopilotSettings({ costThreshold: state.costThreshold });
    const types = db.prepare('SELECT DISTINCT e.activity_type AS t FROM ratings r JOIN events e ON e.id = r.event_id WHERE r.created_at > ?').all(sqlUtc(new Date(state.loadedAt))) as { t: string }[];
    for (const { t } of types) recomputeActivityBaseCost(t);
    // A real chat that played the friend: what it learned from the demo plans goes too.
    const fid = state.friendId;
    if (fid && db.prepare('SELECT 1 FROM people WHERE id = ? AND demo = 0').get(fid)) {
      db.prepare('DELETE FROM person_scores WHERE person_id = ? AND NOT EXISTS (SELECT 1 FROM event_people ep JOIN ratings r ON r.event_id = ep.event_id WHERE ep.person_id = ?)').run(fid, fid);
      recomputePersonScore(fid);
      refreshAutoTraits(fid);
    }
  }
  learnRecoveryMethods(true);
  if (opts.kick !== false) kickAutopilot();
  return { ok: true, message: `Demo data cleared (${events.length} demo plans removed${google ? ', also from Google Calendar' : ''}).` };
}

/** Everything the app holds about you (not your settings or the Google connection). */
const WIPE = [
  'whatsapp_outbox',
  'notifications',
  'predictions',
  'ratings',
  'recovery_blocks',
  'event_people',
  'routine_skips',
  'events',
  'routines',
  'parked_plans',
  'message_stats',
  'person_scores',
  'person_identities',
  'people',
  'heart_samples',
  'screen_hours',
  'screen_time',
  'wellness_daily',
  'energy_checkins',
  'recovery_methods',
  'activity_base_costs',
];

function wipeLocal(): void {
  db.transaction(() => {
    for (const t of WIPE) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("DELETE FROM app_settings WHERE key IN ('demo_state', 'demo_rain', 'autofix_skip', 'energy_mood')").run();
  })();
}

/** Signing in with a different Google account: a fresh start. The database is backed up, the
 * app's data is cleared, the survey shows again, and the autopilot is back to its default (on).
 * When you finish the survey, the demo loads on top of your answers (see preferences PUT). A
 * real chat used as the demo friend is kept for that. */
export async function startNewAccount(): Promise<string> {
  const dir = path.join(path.dirname(db.name), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const backup = path.join(dir, `data-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-before-new-account.sqlite`);
  await db.backup(backup);
  const s = demoState();
  const pending = db.prepare("SELECT value FROM app_settings WHERE key = 'demo_pending'").get() as { value: string } | undefined;
  const kept = db.prepare("SELECT value FROM app_settings WHERE key = 'demo_friend'").get() as { value: string } | undefined;
  const friend = s?.friendId ? s.friend : kept ? kept.value : pending ? ((JSON.parse(pending.value) as { friend?: string }).friend ?? '') : '';
  db.prepare("DELETE FROM app_settings WHERE key = 'demo_friend'").run();
  wipeLocal();
  const city = getPreferences().weatherCity; // the device's city, not the account's
  db.prepare('UPDATE users SET preferences = ?, onboarding_completed = 0 WHERE id = 1').run(JSON.stringify(city ? { weatherCity: city } : {}));
  db.prepare("DELETE FROM app_settings WHERE key = 'autopilot'").run(); // defaults: on
  setSetting('demo_pending', JSON.stringify({ friend }));
  return backup;
}

/** Disconnecting Google: the demo comes off this account's calendar (the app can't reach it
 * afterwards). A real chat used as the friend is remembered for the next account's demo. */
export async function clearDemoBeforeDisconnect(): Promise<void> {
  const s = demoState();
  if (!s) return;
  if (s.friendId) setSetting('demo_friend', s.friend);
  await clearDemo({ kick: false });
}

/** After the survey of a new account: the demo, built on your answers. */
export async function loadPendingDemo(): Promise<boolean> {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'demo_pending'").get() as { value: string } | undefined;
  if (!row) return false;
  db.prepare("DELETE FROM app_settings WHERE key = 'demo_pending'").run();
  const { friend } = JSON.parse(row.value) as { friend?: string };
  try {
    await loadDemo({ friend: friend || undefined, rain: true });
  } catch (err) {
    await clearDemo({ kick: false }).catch(() => undefined); // no half-loaded demo
    throw err;
  }
  if (isGoogleConnected()) {
    syncGoogleCalendar(new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() + 14 * 86_400_000))
      .then(() => runAutopilot())
      .catch((err) => console.warn('[demo] sync after the survey failed:', err instanceof Error ? err.message : err));
  }
  return true;
}

/** A clean slate for a presentation: backs up the database, removes all app data (keeps your
 * settings and the Google connection), removes your own events on Google Calendar (a list of
 * them is saved next to the backup; none of them is sent to guests), then loads the demo and
 * puts its week on Google. Local data goes first: with your contacts gone, removing events on
 * Google can't message anyone. */
export async function resetToDemo(opts: { friend?: string; rain?: boolean; google?: boolean } = {}): Promise<{ ok: true; message: string; backup: string }> {
  const dir = path.join(path.dirname(db.name), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backup = path.join(dir, `data-${stamp}.sqlite`);
  await db.backup(backup);

  setSetting('sync_paused_until', String(Date.now() + 10 * 60_000));
  let removedOnGoogle = 0;
  let leftOnGoogle = 0;
  try {
    await runAutopilot().catch(() => undefined); // a run in progress finishes first

    const client = opts.google !== false && isGoogleConnected() ? getAuthenticatedClient() : null;
    const calendar = client ? google.calendar({ version: 'v3', auth: client }) : null;
    const mine: { id: string; summary?: string | null; start?: unknown; end?: unknown; recurrence?: unknown; description?: string | null }[] = [];
    if (calendar) {
      let pageToken: string | undefined;
      do {
        const { data } = await calendar.events.list({
          calendarId: 'primary',
          timeMin: new Date(Date.now() - 365 * 86_400_000).toISOString(),
          timeMax: new Date(Date.now() + 365 * 86_400_000).toISOString(),
          maxResults: 2500,
          pageToken,
        });
        for (const e of data.items ?? []) {
          if (!e.id || e.status === 'cancelled') continue;
          // Only events you own; someone else's invite stays (removing it would answer them).
          if (e.organizer && e.organizer.self !== true) leftOnGoogle += 1;
          else mine.push({ id: e.id, summary: e.summary, start: e.start, end: e.end, recurrence: e.recurrence, description: e.description });
        }
        pageToken = data.nextPageToken ?? undefined;
      } while (pageToken);
      fs.writeFileSync(path.join(dir, `google-${stamp}.json`), JSON.stringify(mine, null, 2));
    }

    wipeLocal();

    if (calendar) {
      for (const e of mine) {
        try {
          await calendar.events.delete({ calendarId: 'primary', eventId: e.id, sendUpdates: 'none' });
          removedOnGoogle += 1;
        } catch (err) {
          const status = (err as { response?: { status?: number } })?.response?.status ?? (err as { code?: number })?.code;
          if (status === 404 || status === 410) removedOnGoogle += 1;
          else console.warn('[demo] removing a Google event failed:', err instanceof Error ? err.message : err);
        }
      }
    }
  } finally {
    db.prepare("DELETE FROM app_settings WHERE key = 'sync_paused_until'").run();
  }

  const loaded = await loadDemo({ friend: opts.friend, rain: opts.rain });
  // The demo week onto Google now (plans, recharge blocks, uni), not at the next sync.
  if (opts.google !== false && isGoogleConnected()) {
    await syncGoogleCalendar(new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() + 14 * 86_400_000)).catch((err) =>
      console.warn('[demo] sync after reset failed:', err instanceof Error ? err.message : err)
    );
    await runAutopilot().catch(() => undefined);
  }
  return {
    ok: true,
    backup,
    message: `Reset done. ${removedOnGoogle} of your events removed from Google Calendar${leftOnGoogle ? ` (${leftOnGoogle} invites from others left alone)` : ''}. ${loaded.message} Backup: ${path.basename(backup)}.`,
  };
}
