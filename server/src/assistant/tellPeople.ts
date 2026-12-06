// When a plan you have with someone is moved, shortened or cancelled (Fix my week, voice,
// "bring back"), they hear it from you: a short, kind WhatsApp message, sent from WhatsApp
// Web on your computer through the extension. If WhatsApp Web isn't open, the message waits
// in your notifications with Copy / Send on WhatsApp. Never mentions batteries or energy.
import { db } from '../db/client.js';
import type { EventRow } from '../scoring/costModel.js';
import { dateKey } from '../routines/materialize.js';
import { dayWord } from './planner.js';
import { hey, joinAnd, queueWhatsAppReply } from './invites.js';
import { notify } from '../notifications.js';
import { hm } from '../events/overlap.js';

export type PlanChange =
  | { kind: 'move'; newStart: string }
  | { kind: 'shorten'; newEnd: string }
  | { kind: 'cancel' }
  /** A parked (cancelled) plan coming back, at a new time. */
  | { kind: 'restore'; newStart: string };

const DID: Record<PlanChange['kind'], string> = { move: 'moved', shorten: 'shortened', cancel: 'cancelled', restore: 'brought back' };

export interface Person {
  id: number;
  name: string;
  /** Their WhatsApp chat's title, as the extension saw it (else their name). */
  chatName: string;
}

const NOUN: Record<string, string> = {
  dinner: 'dinner',
  lunch: 'lunch',
  coffee: 'coffee',
  drinks: 'drinks',
  party: 'party',
  date: 'date',
  meeting: 'meeting',
  call: 'call',
  family: 'family dinner',
  gym: 'gym session',
  walk: 'walk',
  nature: 'walk',
  music: 'music session',
  gaming: 'game night',
  hobby: 'plans',
};

/** The people on a plan, with how to reach them on WhatsApp. Read before the plan changes. */
export function peopleOf(eventId: number): Person[] {
  return (db
    .prepare(
      `SELECT p.id, p.display_name AS name,
              (SELECT handle FROM person_identities i WHERE i.person_id = p.id AND i.source = 'whatsapp' LIMIT 1) AS chat
       FROM event_people ep JOIN people p ON p.id = ep.person_id WHERE ep.event_id = ?`
    )
    .all(eventId) as { id: number; name: string; chat: string | null }[]).map((r) => ({ id: r.id, name: r.name, chatName: r.chat ?? r.name }));
}

/** Like peopleOf, for people not on an event (a parked plan's person_ids). */
export function peopleByIds(ids: number[]): Person[] {
  const get = db.prepare(
    `SELECT p.id, p.display_name AS name,
            (SELECT handle FROM person_identities i WHERE i.person_id = p.id AND i.source = 'whatsapp' LIMIT 1) AS chat
     FROM people p WHERE p.id = ?`
  );
  return ids
    .map((id) => get.get(id) as { id: number; name: string; chat: string | null } | undefined)
    .filter((r): r is { id: number; name: string; chat: string | null } => Boolean(r))
    .map((r) => ({ id: r.id, name: r.name, chatName: r.chat ?? r.name }));
}

/** People from your chats (the People tab's "From chats"): a WhatsApp chat the extension has
 * read, so there's a real chat to send to. */
export function fromChats(people: Person[]): Person[] {
  const has = db.prepare(
    `SELECT 1 FROM person_identities WHERE person_id = ? AND source = 'whatsapp'
     UNION SELECT 1 FROM message_stats WHERE person_id = ? AND msgs_in + msgs_out > 0 LIMIT 1`
  );
  return people.filter((p) => has.get(p.id, p.id));
}

/** "Ana" for "Ana Petrova"; a number stays whole. */
export const shortName = (name: string) => (/^[+\d]/.test(name) ? name : name.split(/\s+/)[0]);

const time = hm;

/** "tonight", "tomorrow", "Friday", "December 26". */
export function dayOf(iso: string): string {
  const d = new Date(iso);
  const word = dayWord(dateKey(d));
  if (word === 'today') return d.getHours() >= 17 ? 'tonight' : 'today';
  if (word === 'tomorrow') return word;
  // Within the coming week (by calendar day, so Saturday evening is still "Saturday").
  const day0 = new Date();
  day0.setHours(0, 0, 0, 0);
  const d0 = new Date(d);
  d0.setHours(0, 0, 0, 0);
  if (Math.round((d0.getTime() - day0.getTime()) / 86_400_000) > 6) return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  return word;
}
export const onDay = (iso: string) => (/^(today|tonight|tomorrow)$/.test(dayOf(iso)) ? dayOf(iso) : `on ${dayOf(iso)}`);

/** Things someone else usually hosts: you go *to* them ("the wedding"), they aren't "ours". */
const HOSTED = /\b(wedding|birthday|party|concert|offsite|conference|graduation|show|festival|baby shower|housewarming)\b/i;
/** A word from the title says what it is better than the type ("Friend's wedding" is a party). */
const TITLE_NOUN = /\b(wedding|birthday|party|concert|offsite|conference|graduation|show|festival|baby shower|housewarming|game night|movie night|brunch|breakfast|lunch|dinner|coffee|drinks|call|date|walk|hike|run|gym|class|meeting)\b/i;

/** What you'd text them about the change. */
export function changeMessage(event: Pick<EventRow, 'start' | 'activity_type'> & { title?: string }, change: PlanChange, personName: string): string {
  const fromTitle = event.title?.match(TITLE_NOUN)?.[1]?.toLowerCase();
  const noun = fromTitle ?? NOUN[event.activity_type] ?? 'plans';
  const hosted = Boolean(fromTitle && HOSTED.test(fromTitle));
  const our = hosted ? `the ${noun}` : `our ${noun}`;
  const greeting = hey(personName);
  if (change.kind === 'cancel' && hosted) {
    return `${greeting} I'm really sorry, but I can't make it to ${our} ${onDay(event.start)} after all. Hope it's a great one!`;
  }
  if (change.kind === 'restore') {
    if (hosted) return `${greeting} Good news: I can make it to ${our} after all!`;
    return `${greeting} About ${our} I had to cancel: could we do ${dayOf(change.newStart)} at ${time(change.newStart)} instead?`;
  }
  if (change.kind === 'move') {
    const sameDay = dateKey(new Date(event.start)) === dateKey(new Date(change.newStart));
    const to = sameDay ? `${time(change.newStart)} instead` : `${dayOf(change.newStart)} at ${time(change.newStart)}`;
    return `${greeting} Quick heads-up: I need to move ${our} ${sameDay ? `${onDay(event.start)} to` : `from ${dayOf(event.start)} to`} ${to}. Does that still work for you?`;
  }
  if (change.kind === 'shorten') {
    return `${greeting} Quick heads-up: for ${our} ${onDay(event.start)}, I can only stay until ${time(change.newEnd)}. Hope that's okay!`;
  }
  return `${greeting} I'm really sorry, but I need to cancel ${our} ${onDay(event.start)}. Can we find another time soon?`;
}

/** Texts everyone on the plan, right away: sent now if WhatsApp Web is open on your computer,
 * otherwise as soon as it opens (but not after the plan's time or midnight; then it lands
 * in your notifications to send yourself). While it waits there's a notification with
 * "Don't send" / "Copy instead". Returns a sentence for the app's reply ('' if nobody). */
export function tellPeople(event: Pick<EventRow, 'title' | 'start' | 'activity_type'>, people: Person[], change: PlanChange): string {
  if (!people.length) return '';
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const planTime = Math.min(
    new Date(event.start).getTime(),
    change.kind === 'move' || change.kind === 'restore' ? new Date(change.newStart).getTime() : Infinity
  );
  const waitUntil = Math.min(planTime, midnight.getTime());
  const did = DID[change.kind];
  const texting: string[] = [];
  const later: string[] = [];
  const notQueued: string[] = [];
  for (const p of people) {
    const name = shortName(p.name);
    const text = changeMessage(event, change, p.name);
    const q = waitUntil > Date.now() ? queueWhatsAppReply(p.chatName, text, undefined, { waitUntil }) : { ok: false, waiting: false, id: undefined };
    if (q.ok && !q.waiting) {
      texting.push(name);
    } else if (q.ok && q.id) {
      notify('autopilot', `Telling ${name} when WhatsApp Web opens`, `You ${did} ${event.title}. This goes to ${name} as soon as WhatsApp Web is open on your computer:`, {
        dedupeKey: `tell-waiting-${q.id}`,
        action: { type: 'tell', personName: p.name, chatName: p.chatName, draft: text, queued: q.id },
      });
      later.push(name);
    } else {
      notify('suggestion', `Let ${name} know`, `You ${did} ${event.title}. Send this so ${name} knows:`, {
        action: { type: 'tell', personName: p.name, chatName: p.chatName, draft: text },
      });
      notQueued.push(name);
    }
  }
  return [
    texting.length ? ` I'm letting ${joinAnd(texting)} know on WhatsApp.` : '',
    later.length ? ` ${joinAnd(later)} will get a WhatsApp message as soon as WhatsApp Web is open on your computer.` : '',
    notQueued.length ? ` A message for ${joinAnd(notQueued)} is ready in your notifications.` : '',
  ].join('');
}

/** For a change you made outside the app (you moved the plan in Google Calendar): nothing is
 * sent by itself. Each person gets a notification with the message ready, and you press
 * Send (or Copy). Once per person per new time. */
export function askToTell(event: Pick<EventRow, 'id' | 'title' | 'start' | 'activity_type'>, people: Person[], change: PlanChange): void {
  const when =
    change.kind === 'move'
      ? `It's now ${dayOf(change.newStart)} at ${time(change.newStart)}. `
      : '';
  for (const p of people) {
    const did = change.kind === 'cancel' ? 'deleted' : DID[change.kind];
    notify('suggestion', `You ${did} ${event.title}. Tell ${shortName(p.name)}?`, `${when}A message for ${shortName(p.name)}:`, {
      eventId: change.kind === 'cancel' ? null : event.id, // a deleted plan has no row left to point at
      dedupeKey: `moved-${event.id}-${change.kind === 'move' ? change.newStart : change.kind}-${p.id}`,
      action: { type: 'tell', personName: p.name, chatName: p.chatName, draft: changeMessage(event, change, p.name) },
    });
  }
}
