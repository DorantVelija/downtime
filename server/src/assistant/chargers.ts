// Add good time, not just block bad time.
//   - Schedule your chargers: when a green day is coming up and you haven't seen someone who
//     energizes you in a few weeks, the app drafts an invite to them for that day.
//   - Bring parked plans back: when a cancelled plan fits on a good day again, it offers to
//     put it back *and* message the people on it with the new time.
// Both only suggest: nothing is sent or added until you press the button.
import { db } from '../db/client.js';
import { notify } from '../notifications.js';
import { computeWeek } from '../scoring/forecast.js';
import { predictEventCost, type EventRow } from '../scoring/costModel.js';
import { traitsOf } from '../people/traits.js';
import { findOverlap, hm } from '../events/overlap.js';
import { hey } from './invites.js';
import { dayWord } from './planner.js';
import { onDay, shortName } from './tellPeople.js';
import { listParked, restorePreview } from './fixWeek.js';

const WEEK = 7 * 86_400_000;
const NOT_SEEN_DAYS = 21;

export interface ChargerIdea {
  personId: number;
  name: string;
  chatName: string;
  /** Weeks since you last had a plan together; null if never (in the calendar). */
  weeks: number | null;
  why: string;
  date: string;
  start: string;
  end: string;
  /** How that day would end with the plan. */
  after: number;
  draft: string;
}

/** People who energize or calm you (traits learned from chats/ratings, or set by you), with
 * the reason as a clause about them: "plans with Ana leave you better off". */
function chargers(): { id: number; name: string; chatName: string; why: string }[] {
  const people = db
    .prepare(
      `SELECT p.id, p.display_name AS name,
              (SELECT handle FROM person_identities i WHERE i.person_id = p.id AND i.source = 'whatsapp' LIMIT 1) AS chat
       FROM people p WHERE p.relationship != 'work'`
    )
    .all() as { id: number; name: string; chat: string | null }[];
  const out: { id: number; name: string; chatName: string; why: string }[] = [];
  for (const p of people) {
    const t = traitsOf(p.id);
    const n = shortName(p.name);
    const auto = t.auto.find((a) => a.trait === 'energizing' && !t.off.includes('energizing'));
    const why = t.effective.includes('energizing')
      ? auto?.fromRatings
        ? `plans with ${n} leave you better off`
        : auto && !t.manual.includes('energizing')
          ? `you love texting ${n}`
          : `${n} energizes you`
      : t.effective.includes('calming')
        ? `${n} calms you down`
        : null;
    if (why) out.push({ id: p.id, name: p.name, chatName: p.chat ?? p.name, why });
  }
  return out;
}

function lastSeen(personId: number): number | null {
  const r = db
    .prepare('SELECT MAX(e.start) AS s FROM events e JOIN event_people ep ON ep.event_id = e.id WHERE ep.person_id = ? AND e.start < ?')
    .get(personId, new Date().toISOString()) as { s: string | null };
  return r.s ? new Date(r.s).getTime() : null;
}

function hasPlanSoon(personId: number): boolean {
  return Boolean(
    db
      .prepare('SELECT 1 FROM events e JOIN event_people ep ON ep.event_id = e.id WHERE ep.person_id = ? AND e.start >= ? AND e.start <= ? LIMIT 1')
      .get(personId, new Date().toISOString(), new Date(Date.now() + 2 * WEEK).toISOString())
  );
}

function suggestedLately(personId: number): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM notifications WHERE dedupe_key LIKE ? AND created_at > datetime('now', '-7 days') LIMIT 1").get(`charger-${personId}-%`)
  );
}

/** The best green evening this week for a 2-hour catch-up with them. */
function greenSlot(personId: number, name: string): { date: string; start: string; end: string; after: number } | null {
  const { forecast } = computeWeek();
  let best: { date: string; start: string; end: string; after: number } | null = null;
  for (const day of forecast.slice(1)) {
    if (day.endOfDayBattery < 65 || day.willingness.label === 'Low') continue;
    for (const hour of [19, 18, 17, 20]) {
      const s = new Date(`${day.date}T00:00:00`);
      s.setHours(hour, 0, 0, 0);
      const start = s.toISOString();
      const end = new Date(s.getTime() + 2 * 3_600_000).toISOString();
      if (s.getTime() < Date.now() + 3 * 3_600_000 || findOverlap(start, end)) continue;
      const row: EventRow = { id: -1, title: `Catch up with ${name}`, start, end, activity_type: 'coffee', group_size: 2, is_work: 0, source: 'manual', mandatory: 0 };
      const after = Math.min(100, Math.round(day.endOfDayBattery - predictEventCost(row, [personId]).predictedCost));
      if (after >= 55 && (!best || after > best.after)) best = { date: day.date, start, end, after };
      break; // one time per day: the first free evening hour
    }
  }
  return best;
}

/** People who energize you, not seen for 3+ weeks, with a good evening for them this week. */
export function chargerIdeas(max = 3, opts: { includeRecent?: boolean } = {}): ChargerIdea[] {
  const ideas: ChargerIdea[] = [];
  for (const c of chargers()) {
    const seen = lastSeen(c.id);
    if (seen !== null && Date.now() - seen < NOT_SEEN_DAYS * 86_400_000) continue;
    if (hasPlanSoon(c.id)) continue;
    if (!opts.includeRecent && suggestedLately(c.id)) continue;
    const slot = greenSlot(c.id, c.name);
    if (!slot) continue;
    const draft = `${hey(c.name)} It's been a while! Are you free ${onDay(slot.start)} around ${hm(slot.start)}? Would love to catch up.`;
    ideas.push({
      personId: c.id,
      name: c.name,
      chatName: c.chatName,
      weeks: seen === null ? null : Math.floor((Date.now() - seen) / WEEK),
      why: c.why,
      ...slot,
      draft,
    });
  }
  // Longest not seen first ("never" counts as long).
  return ideas.sort((a, b) => (b.weeks ?? 99) - (a.weeks ?? 99)).slice(0, max);
}

export function chargerTitle(i: ChargerIdea): string {
  const n = shortName(i.name);
  return i.weeks === null ? `Time to see ${n}?` : `You haven't seen ${n} in ${i.weeks} weeks`;
}

/** Leaves the top idea(s) as a notification with the invite ready (Copy / Send). */
export function suggestChargers(max = 1): ChargerIdea[] {
  const ideas = chargerIdeas(max);
  for (const i of ideas) {
    const n = shortName(i.name);
    const day = dayWord(i.date);
    notify('suggestion', chargerTitle(i), `${day.charAt(0).toUpperCase()}${day.slice(1)} looks like a good day (it would still end around ${i.after}%), and ${i.why}. Ask ${n}?`, {
      dedupeKey: `charger-${i.personId}-${i.date}`,
      action: { type: 'tell', personName: i.name, chatName: i.chatName, draft: i.draft },
    });
  }
  return ideas;
}

/** Parked plans that fit on a good day again: one suggestion, with the messages ready. */
export function suggestRestores(max = 1): number {
  let made = 0;
  for (const p of listParked()) {
    if (made >= max) break;
    const pre = restorePreview(p);
    if (!pre) continue;
    const day = dayWord(pre.date);
    const created = notify(
      'suggestion',
      `Bring back ${p.title}?`,
      `${day.charAt(0).toUpperCase()}${day.slice(1)} at ${hm(pre.start)} works: that day would still end around ${pre.after}%.${
        pre.messages.length ? ` ${pre.messages.map((m) => m.name).join(' and ')} would get the new time:` : ''
      }`,
      {
        dedupeKey: `restore-${p.id}-${pre.date}`,
        action: { type: 'restore', parkedId: p.id, date: pre.date, start: pre.start, messages: pre.messages },
      }
    );
    if (created) made += 1;
  }
  return made;
}
