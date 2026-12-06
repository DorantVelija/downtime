// "Wanna hang Friday at 7?" arriving on WhatsApp while Friday 7pm is recharge time (or a day
// already in the red): Downtime drafts a kind reply with a better time. The extension shows
// it on WhatsApp Web (and as a desktop notification); you press Send and it sends it. You
// can also send it from the phone app or the web app: it's queued here and the extension
// sends it from WhatsApp Web on your computer. "Go anyway" adds the plan, and the autopilot
// moves the recharge time around it.
//
// Only the one invite message is sent here (from the extension, to this local server), and
// it isn't stored: just used to read the day and time.
import { findOverlap } from '../events/overlap.js';
import { db } from '../db/client.js';
import { parseDay, parseTimespan, normalizeSpoken } from '../util/timeParse.js';
import { computeWeek } from '../scoring/forecast.js';
import { predictEventCost, type EventRow } from '../scoring/costModel.js';
import { closestNameMatch } from '../util/fuzzyMatch.js';
import { dateKey } from '../routines/materialize.js';
import { dayWord } from './planner.js';
import { createEventRecord } from '../events/create.js';
import { runAutopilot } from '../autopilot/recovery.js';
import { notify } from '../notifications.js';

const INVITE_RE =
  /\b(hang ?out|hang|meet( up)?|grab (a )?(coffee|drink|drinks|food|lunch|dinner|bite)|coffee|drinks?|dinner|lunch|brunch|come over|come with|join (us|me)|party|wanna|want to|down (for|to)|let'?s (go|do|get|meet|hang)|are you free|you free|free (tonight|tomorrow|later|this)|plans (tonight|tomorrow|this))\b/i;
const NOT_INVITE_RE = /\b(can'?t (make it|come)|cancel|rain ?check|next time)\b/i;
/** "Yeah", "sure", "sounds good", "let's do it": a yes to the time you suggested. */
const AGREE_RE = /\b(yes|yeah|yea|yep|yup|sure|ok|okay|sounds (good|great|perfect)|perfect|deal|great|works( for me)?|let's do|see you)\b/i;
/** Phones type curly apostrophes ("let’s"): read them as plain ones. */
const straight = (s: string) => s.replace(/[‘’‚‛`´]/g, "'");

/** "Could we do Saturday evening instead?" (the reply you sent) -> "Saturday evening". */
export function proposalIn(text: string): string | null {
  const m = /\b(?:could we do|can we do|how about|what about)\s+(.+?)(?:\s+instead)?\s*[?.!]*\s*$/i.exec(straight(text).trim());
  return m ? m[1] : null;
}

export interface InviteCheck {
  invite: boolean;
  personName: string;
  personId: number | null;
  when: { start: string; end: string; label: string } | null;
  /** Why it's a bad time, or null when you're free and have the energy. */
  conflict: 'busy' | 'recharge_time' | 'red_day' | 'low_energy' | null;
  explanation: string;
  predictedCost: number | null;
  dayEndsAt: number | null;
  alternative: { date: string; label: string; start: string } | null;
  /** The reply: a kind "no, how about…" when it clashes, "Sure, I'd love to!" when you're free. */
  draft: string | null;
  /** How a reply names that time: "tonight", "tomorrow afternoon". */
  phrase: string | null;
  /** Why, in a few words: "recharge time (9:30 PM–11:00 PM)", "you're free". */
  short: string;
  /** Every time they asked about (several messages in a row), soonest first. */
  asks: { label: string; start: string; end: string; conflict: 'busy' | 'recharge_time' | 'red_day' | 'low_energy' | null }[];
  /** They said yes to the time you suggested: the plan is agreed. */
  agreed?: boolean;
  /** ...and it was put in your calendar (with what that said). */
  added?: boolean;
  addedMessage?: string;
}

/** "Hey Ana!", or just "Hey!" when the chat is a phone number ("+389 71…"). */
export function hey(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return /^\p{L}/u.test(first) && !/\d/.test(first) ? `Hey ${first}!` : 'Hey!';
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function guessType(t: string): string {
  if (/\b(dinner)\b/.test(t)) return 'dinner';
  if (/\b(lunch|brunch)\b/.test(t)) return 'lunch';
  if (/\bparty\b/.test(t)) return 'party';
  if (/\b(coffee)\b/.test(t)) return 'coffee';
  if (/\b(drinks?|bar|pub)\b/.test(t)) return 'drinks';
  return 'hangout';
}

function partOfDay(d: Date): string {
  const h = d.getHours();
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

function whenLabel(start: Date): string {
  const word = dayWord(dateKey(start));
  const time = start.toLocaleTimeString(undefined, { hour: 'numeric', minute: start.getMinutes() ? '2-digit' : undefined });
  if (word === 'today' && start.getHours() >= 17) return `tonight at ${time}`;
  return `${word} at ${time}`;
}

function matchPerson(name: string): { id: number; display_name: string } | null {
  const people = db.prepare('SELECT id, display_name FROM people').all() as { id: number; display_name: string }[];
  const viaWhatsApp = db
    .prepare("SELECT p.id, p.display_name FROM person_identities i JOIN people p ON p.id = i.person_id WHERE i.source = 'whatsapp' AND i.handle = ?")
    .get(name) as { id: number; display_name: string } | undefined;
  return viaWhatsApp ?? people.find((p) => p.display_name.toLowerCase() === name.toLowerCase()) ?? closestNameMatch(name, people);
}

function overlappingBlock(start: Date, end: Date): { start: string; end: string } | undefined {
  return db
    .prepare("SELECT start, end FROM recovery_blocks WHERE status = 'accepted' AND start < ? AND end > ? ORDER BY start LIMIT 1")
    .get(end.toISOString(), start.toISOString()) as { start: string; end: string } | undefined;
}

export function checkInvite(personName: string, text: string, sentAt?: string): InviteCheck {
  const now = sentAt && !Number.isNaN(Date.parse(sentAt)) && Date.parse(sentAt) > Date.now() - 2 * 86_400_000 ? new Date(sentAt) : new Date();
  const t = normalizeSpoken(straight(text));
  const person = matchPerson(personName);
  const greeting = hey(person?.display_name ?? personName);
  const base: InviteCheck = {
    invite: false,
    personName: person?.display_name ?? personName,
    personId: person?.id ?? null,
    when: null,
    conflict: null,
    explanation: '',
    predictedCost: null,
    dayEndsAt: null,
    alternative: null,
    draft: null,
    phrase: null,
    short: '',
    asks: [],
  };
  if (!INVITE_RE.test(t) || NOT_INVITE_RE.test(t) || t.length > 400) return base;

  // When? Explicit day/time if given; "are you free?" with nothing else means tonight.
  const type = guessType(t);
  const hasDay = parseDay(t, now) !== null;
  const hasTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\bat \d{1,2}\b|\b(morning|afternoon|evening|tonight|lunch)\b/.test(t);
  const span = parseTimespan(hasDay || hasTime ? t : `${t} tonight`, now, { activityType: type === 'hangout' || type === 'coffee' || type === 'drinks' ? 'dinner' : type });
  let start = span.start;
  if (!hasTime && type === 'coffee') start.setHours(15, 0, 0, 0);
  // "dinner at 8", "drinks at 10": without am/pm a social plan means the evening.
  // "dinner at 8", "party from 9 to 1": without am/pm a social plan means the evening.
  const bare = /\b(at|from)\s+\d{1,2}(:\d{2})?\b(?!\s*(am|pm))/.test(t) && !/\b\d{1,2}(:\d{2})?\s*am\b/.test(t);
  const evening = bare && ['dinner', 'drinks', 'party', 'hangout'].includes(type) && start.getHours() >= 1 && start.getHours() <= 11;
  if (evening) start = new Date(start.getTime() + 12 * 3_600_000);
  const durH = type === 'coffee' ? 1 : type === 'party' ? 3 : 2;
  // A range ("7 to 9pm") sets the end; otherwise a typical length for that kind of plan.
  const isRange = span.explicitTime && /\b(to|until|till)\b|\d\s*-\s*\d/.test(t);
  let end = isRange ? new Date(span.end) : new Date(start.getTime() + durH * 3_600_000);
  if (isRange && evening && end.getHours() < 12) end = new Date(end.getTime() + 12 * 3_600_000);
  while (end <= start) end = new Date(end.getTime() + 12 * 3_600_000); // "9 to 1" ends after midnight
  // "Later today?" / "tonight?" with no clock time, sent at 19:03: not 19:00 (already
  // started), but the next full hour from now.
  const clockTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b(at|from)\s+\d{1,2}\b/.test(t);
  if (!clockTime && start.getTime() < Date.now() + 15 * 60_000 && dateKey(start) === dateKey(new Date())) {
    const len = end.getTime() - start.getTime();
    start = new Date();
    start.setHours(start.getHours() + 1, 0, 0, 0);
    end = new Date(start.getTime() + len);
  }
  if (end.getTime() < Date.now()) return base; // already over

  const probe: EventRow = {
    id: -1,
    title: 'invite',
    start: start.toISOString(),
    end: end.toISOString(),
    activity_type: type,
    group_size: 2,
    is_work: 0,
    source: 'manual',
    mandatory: 0,
  };
  const cost = Math.round(predictEventCost(probe, person ? [person.id] : []).predictedCost);
  const week = computeWeek();
  const date = dateKey(start);
  const day = week.forecast.find((d) => d.date === date);
  const dayEnd = day ? Math.round(day.endOfDayBattery - Math.max(0, cost) * (week.signals.dayAdjust.drain[week.forecast.indexOf(day)] ?? 1)) : null;
  const block = overlappingBlock(start, end);
  const clash = findOverlap(start.toISOString(), end.toISOString());
  // The plan with them that's already there (agreed earlier): that's this one, not a clash.
  const already =
    clash &&
    (clash.title === `Meet ${person?.display_name ?? personName}` ||
      (person && db.prepare('SELECT 1 FROM event_people WHERE event_id = ? AND person_id = ?').get(clash.id, person.id)))
      ? clash
      : null;
  const busy = already ? null : clash;

  let conflict: InviteCheck['conflict'] = null;
  let explanation: string;
  let short: string;
  if (already) {
    explanation = `${already.title} is already in your calendar.`;
    short = 'already in your calendar';
  } else if (busy) {
    conflict = 'busy';
    explanation = `You already have ${busy.title} then.`;
    short = `you have ${busy.title}`;
  } else if (block && !already) {
    conflict = 'recharge_time';
    const span = `${new Date(block.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}–${new Date(block.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
    explanation = `That's your recharge time (${span}).`;
    short = `recharge time (${span})`;
  } else if (dayEnd !== null && dayEnd < 25) {
    conflict = 'red_day';
    explanation = `${cap(dayWord(date))} would end around ${Math.max(0, dayEnd)}%.`;
    short = `you'd end the day around ${Math.max(0, dayEnd)}%`;
  } else if (day && day.willingness.label === 'Low') {
    conflict = 'low_energy';
    explanation = `You'll probably not be up for more plans ${dayWord(date)}.`;
    short = 'low on energy';
  } else {
    explanation = `You're free${dayEnd !== null ? `: ${dayWord(date)} would end around ${dayEnd}%` : ''}.`;
    short = "you're free";
  }

  // A better time: the next days where the same plan leaves you comfortably above the red
  // and doesn't land on recharge time.
  let alternative: InviteCheck['alternative'] = null;
  if (conflict) {
    for (let i = 0; i < week.forecast.length; i++) {
      const d = week.forecast[i];
      if (d.date <= date) continue;
      const s = new Date(`${d.date}T00:00:00`);
      s.setHours(start.getHours(), start.getMinutes(), 0, 0);
      const e = new Date(s.getTime() + (end.getTime() - start.getTime()));
      const after = d.endOfDayBattery - Math.max(0, cost) * (week.signals.dayAdjust.drain[i] ?? 1);
      if (after >= 45 && d.willingness.label !== 'Low' && !overlappingBlock(s, e) && !findOverlap(s.toISOString(), e.toISOString())) {
        alternative = { date: d.date, label: `${dayWord(d.date)} ${partOfDay(s)}`, start: s.toISOString() };
        break;
      }
    }
  }

  // Warm, platonic, no over-explaining; never mentions batteries or anyone's "traits".
  const dw = dayWord(date);
  const when = dw === 'today' ? (start.getHours() >= 17 ? 'tonight' : `this ${partOfDay(start)}`) : `${dw} ${partOfDay(start)}`;
  let draft = `Sure, I'd love to! See you ${whenLabel(start)}.`;
  if (conflict) {
    const why =
      conflict === 'busy'
        ? `I already have plans ${when}`
        : conflict === 'recharge_time'
        ? `I've kept ${when} free to rest`
        : conflict === 'red_day'
          ? `${dw} is already a really full day for me`
          : `I'm pretty worn out ${when}`;
    draft = alternative
      ? `${greeting} I'd love to, but ${why}. Could we do ${alternative.label} instead?`
      : `${greeting} Thanks for asking, but ${why}. Can we find another time soon?`;
  }

  return {
    ...base,
    invite: true,
    when: { start: start.toISOString(), end: end.toISOString(), label: whenLabel(start) },
    conflict,
    explanation,
    predictedCost: cost,
    dayEndsAt: dayEnd,
    alternative,
    draft,
    phrase: when,
    short,
    asks: [{ label: whenLabel(start), start: start.toISOString(), end: end.toISOString(), conflict }],
  };
}

/** Several messages in a row ("wanna hang later today?", "like 9pm?", "or Sunday at 3?"):
 * one answer for all of them. The same day asked twice counts once (the newer message).
 * If any of the times is free, the reply says yes to that one; otherwise one kind "no" that
 * names every time, with a better one. */
export function checkInviteMessages(personName: string, messages: { text: string; sentAt?: string }[], replyTo?: string): InviteCheck {
  const agreed = replyTo ? agreedTo(personName, messages, replyTo) : null;
  if (agreed) return agreed;
  const all = messages.slice(-5).map((m) => checkInvite(personName, m.text, m.sentAt));
  const found = all.filter((r) => r.invite && r.when);
  if (found.length <= 1) return found[0] ?? all[all.length - 1];

  const byDay = new Map<string, InviteCheck>();
  for (const r of found) byDay.set(dateKey(new Date(r.when!.start)), r);
  const each = [...byDay.values()].sort((a, b) => a.when!.start.localeCompare(b.when!.start));
  if (each.length === 1) return each[0];

  const asks = each.map((r) => r.asks[0]);
  const explanation = each.map((r) => `${cap(r.when!.label)}: ${r.short}.`).join(' ');
  const greeting = hey(each[0].personName);
  const clashes = each.filter((r) => r.conflict);
  const free = each.find((r) => !r.conflict);
  if (free) {
    const draft = clashes.length
      ? `${greeting} ${cap(joinAnd(clashes.map((c) => c.phrase!)))} doesn't work for me, but ${free.when!.label} sounds great!`
      : free.draft;
    return { ...free, draft, explanation, asks };
  }
  const last = clashes[clashes.length - 1];
  const when = joinAnd(clashes.map((c) => c.phrase!));
  const why = clashes.every((c) => c.conflict === 'recharge_time')
    ? `I've kept ${when} free to rest`
    : clashes.every((c) => c.conflict === 'busy')
      ? `I already have plans ${when}`
      : `${when} don't really work for me, I need a bit of downtime`;
  const draft = last.alternative
    ? `${greeting} I'd love to, but ${why}. Could we do ${last.alternative.label} instead?`
    : `${greeting} Thanks for asking, but ${why}. Can we find another time soon?`;
  return { ...clashes[0], alternative: last.alternative, draft, explanation, asks };
}

/** Your last message suggested a time ("Could we do Saturday evening instead?") and they said
 * yes ("Sure!", "Yeah let's do Saturday at 8"): the plan is agreed, at their time if they named
 * one on that day, otherwise at yours. Null if they named another day (that's a new ask). */
function agreedTo(personName: string, messages: { text: string; sentAt?: string }[], replyTo: string): InviteCheck | null {
  const frag = proposalIn(replyTo);
  if (!frag) return null;
  const last = messages[messages.length - 1];
  const yes = messages.some((m) => AGREE_RE.test(straight(m.text).toLowerCase()));
  const proposed = checkInvite(personName, `let's meet ${frag}`, last?.sentAt);
  if (!proposed.invite || !proposed.when) return null;
  const proposedDay = dateKey(new Date(proposed.when.start));
  let pick: InviteCheck | null = null;
  for (const m of messages) {
    const now = m.sentAt && !Number.isNaN(Date.parse(m.sentAt)) ? new Date(m.sentAt) : new Date();
    const day = parseDay(normalizeSpoken(straight(m.text)), now);
    if (!day) continue;
    if (dateKey(day) !== proposedDay) return null; // another day: a new ask, answered as usual
    const r = checkInvite(personName, m.text, m.sentAt);
    if (r.invite && r.when && dateKey(new Date(r.when.start)) === proposedDay) pick = r;
  }
  if (!pick && !yes) return null;
  const r = pick ?? proposed;
  return {
    ...r,
    agreed: true,
    explanation: `${r.personName} said yes to ${r.when!.label}.`,
    draft: r.conflict === 'busy' ? r.draft : `Perfect, see you ${r.when!.label}!`,
  };
}

/** Same check for the newest unanswered messages, plus an in-app notification with the reply
 * (the phone / web app can send it), once per invite. A yes to the time you suggested goes
 * straight into the calendar (unless something else is there by now). */
export async function checkInviteAndNotify(
  personName: string,
  messages: { text: string; sentAt?: string }[],
  key?: string,
  replyTo?: string
): Promise<InviteCheck> {
  const r = checkInviteMessages(personName, messages, replyTo);
  const sentAt = messages[messages.length - 1]?.sentAt;
  if (r.agreed && r.when && r.conflict !== 'busy') {
    const res = await acceptInvite(personName, r.when.start, r.when.end);
    r.added = res.ok;
    r.addedMessage = res.message;
    notify('suggestion', `${r.personName} said yes: ${r.when.label}`, `${res.message} Send a quick confirmation?`, {
      dedupeKey: `invite-${key ?? `${personName}-${r.when.start}`}`,
      action: {
        type: 'invite',
        personName: r.personName,
        chatName: personName,
        draft: r.draft ?? `Perfect, see you ${r.when.label}!`,
        free: true,
        added: true,
        start: r.when.start,
        end: r.when.end,
        sentAt: sentAt && !Number.isNaN(Date.parse(sentAt)) ? new Date(sentAt).toISOString() : new Date().toISOString(),
      },
    });
    return r;
  }
  if (r.invite && r.when && r.draft) {
    const about = r.asks.length > 1 ? r.asks.map((a) => a.label).join(' or ') : r.when.label;
    const body = r.conflict
      ? `${r.explanation} Here's a reply you could send:`
      : `${r.explanation} Say yes and add it to your calendar?`;
    notify('suggestion', `${r.personName} asked to meet ${about}`, body, {
      dedupeKey: `invite-${key ?? `${personName}-${r.when?.start}`}`,
      action: {
        type: 'invite',
        personName: r.personName,
        chatName: personName,
        draft: r.draft,
        free: !r.conflict,
        start: r.when?.start,
        end: r.when?.end,
        sentAt: sentAt && !Number.isNaN(Date.parse(sentAt)) ? new Date(sentAt).toISOString() : new Date().toISOString(),
      },
    });
  }
  return r;
}

/** "Go anyway": add it to the calendar with them; the autopilot re-plans recharge time. */
export async function acceptInvite(personName: string, start: string, end: string, title?: string): Promise<{ ok: boolean; message: string }> {
  const person = matchPerson(personName);
  const name = person?.display_name ?? personName;
  // Already there (added when they said yes, or tapped twice): not a second copy.
  const dup = db
    .prepare(
      `SELECT e.title FROM events e WHERE e.start < ? AND e.end > ?
       AND (e.title = ? OR EXISTS (SELECT 1 FROM event_people ep WHERE ep.event_id = e.id AND ep.person_id = ?)) LIMIT 1`
    )
    .get(end, start, title ?? `Meet ${name}`, person?.id ?? -1) as { title: string } | undefined;
  if (dup) return { ok: true, message: `${dup.title} is already in your calendar ${whenLabel(new Date(start))}.` };
  const { row } = await createEventRecord({
    title: title ?? `Meet ${name}`,
    start,
    end,
    activity_type: 'hangout',
    person_ids: person ? [person.id] : [],
  });
  await runAutopilot();
  const block = db
    .prepare("SELECT start, end FROM recovery_blocks WHERE after_event_id = ? AND status = 'accepted' LIMIT 1")
    .get(row.id) as { start: string; end: string } | undefined;
  const fmt = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return {
    ok: true,
    message: `Added ${row.title} ${whenLabel(new Date(start))}.${block ? ` Recharge time moved to ${fmt(block.start)}–${fmt(block.end)}.` : ''}`,
  };
}

// ---- sending from the phone / web app ----------------------------------------------------
// WhatsApp has no API for personal chats, so messages go out through WhatsApp Web on your
// computer: the extension asks here every few seconds and sends what's waiting.
//   - A reply to an invite is only queued while WhatsApp Web is open, and dropped (not sent
//     late) if it isn't picked up within 15 minutes.
//   - A heads-up about a plan you changed or deleted can wait for WhatsApp Web to open, but
//     never past the plan's time or midnight (it says "tonight" / "tomorrow", which would be
//     wrong the next day). Then you get it in your notifications to send yourself.
// Kept in the local database (so a server restart doesn't lose it) and removed once handled.

interface OutboxRow {
  id: number;
  chat_name: string;
  person_name: string;
  text: string;
  /** When their invite arrived: if you replied after this, the extension doesn't send. */
  since: string | null;
  queued_at: number;
  expires_at: number;
  status: 'queued' | 'sending';
}

db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_name TEXT NOT NULL,
  person_name TEXT NOT NULL,
  text TEXT NOT NULL,
  since TEXT,
  queued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
)`);

let lastExtensionPoll = 0;
const OUTBOX_TTL_MS = 15 * 60_000;

/** True while WhatsApp Web is open with the extension (it polls every few seconds). */
export function whatsappWebLive(): boolean {
  return Date.now() - lastExtensionPoll < 30_000;
}

/** Queues a WhatsApp message. Without `waitUntil` it needs WhatsApp Web open right now;
 * with it, the message waits for WhatsApp Web until then (`waiting: true`). */
export function queueWhatsAppReply(
  chatName: string,
  text: string,
  since?: string,
  opts: { waitUntil?: number } = {}
): { ok: boolean; message: string; id?: number; waiting?: boolean } {
  const name = (matchPerson(chatName)?.display_name ?? chatName).split(/\s+/)[0];
  // Presentation demo people aren't real chats: never queue anything for WhatsApp Web.
  const demoOnly =
    /\(demo\)\s*$/i.test(chatName) ||
    // A demo person's name, without a real WhatsApp chat of their own.
    db
      .prepare(
        `SELECT 1 FROM people p WHERE p.demo = 1 AND p.display_name = ?
         AND NOT EXISTS (SELECT 1 FROM person_identities i WHERE i.person_id = p.id AND i.source = 'whatsapp')`
      )
      .get(chatName);
  if (demoOnly) return { ok: true, message: `Sent to ${name} (a demo contact, so nothing really went out).` };
  const live = whatsappWebLive();
  if (!live && !opts.waitUntil) {
    return { ok: false, message: "WhatsApp Web isn't open on your computer (with the Downtime extension), so it can't send. Copy the reply instead." };
  }
  const existing = db.prepare('SELECT id FROM whatsapp_outbox WHERE chat_name = ? AND text = ?').get(chatName, text) as { id: number } | undefined;
  if (existing) return { ok: true, id: existing.id, waiting: !live, message: `Already sending it to ${name}.` };
  const now = Date.now();
  const r = db
    .prepare('INSERT INTO whatsapp_outbox (chat_name, person_name, text, since, queued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(
      chatName,
      matchPerson(chatName)?.display_name ?? chatName,
      text,
      // A reply to their invite isn't sent if you answered in the meantime; a heads-up about a
      // changed plan (no `since`) always is.
      since && !Number.isNaN(Date.parse(since)) ? since : null,
      now,
      Math.max(now + OUTBOX_TTL_MS, opts.waitUntil ?? 0)
    );
  return {
    ok: true,
    id: Number(r.lastInsertRowid),
    waiting: !live,
    message: live ? `Sending it to ${name} from WhatsApp Web on your computer…` : `It goes to ${name} as soon as WhatsApp Web is open on your computer.`,
  };
}

/** "Don't send" / "Copy instead" on a waiting message. False if it already went out. */
export function cancelOutbox(id: number): boolean {
  return db.prepare("DELETE FROM whatsapp_outbox WHERE id = ? AND status = 'queued'").run(id).changes > 0;
}

/** The extension's poll: what's waiting to be sent (each item is handed out once). */
export function takeOutbox(): { id: number; chatName: string; text: string; since: string | null }[] {
  lastExtensionPoll = Date.now();
  const expired = db.prepare('SELECT * FROM whatsapp_outbox WHERE expires_at < ?').all(Date.now()) as OutboxRow[];
  for (const o of expired) {
    if (o.status === 'queued') {
      notify('autopilot', `Didn't send your message to ${o.person_name.split(/\s+/)[0]}`, "WhatsApp Web wasn't open in time. Copy it and send it yourself:", {
        action: { type: 'tell', personName: o.person_name, chatName: o.chat_name, draft: o.text },
      });
    }
    db.prepare('DELETE FROM whatsapp_outbox WHERE id = ?').run(o.id);
  }
  const ready = db.prepare("SELECT * FROM whatsapp_outbox WHERE status = 'queued' ORDER BY id").all() as OutboxRow[];
  if (ready.length) db.prepare(`UPDATE whatsapp_outbox SET status = 'sending' WHERE id IN (${ready.map(() => '?').join(',')})`).run(...ready.map((o) => o.id));
  return ready.map((o) => ({ id: o.id, chatName: o.chat_name, text: o.text, since: o.since }));
}

/** The extension reports back; the phone / web app hears about it as a notification. */
export function finishOutbox(id: number, status: 'sent' | 'skipped' | 'failed', message?: string): boolean {
  const item = db.prepare('SELECT * FROM whatsapp_outbox WHERE id = ?').get(id) as OutboxRow | undefined;
  if (!item) return false;
  db.prepare('DELETE FROM whatsapp_outbox WHERE id = ?').run(id);
  const first = item.person_name.split(/\s+/)[0];
  notify(
    'autopilot',
    status === 'sent' ? `Sent to ${first} on WhatsApp` : status === 'skipped' ? `Didn't send to ${first}` : `Couldn't send to ${first}`,
    status === 'sent' ? `“${item.text}”` : (message ?? null),
    // A heads-up about a changed plan that didn't go out: keep it so you can send it yourself.
    status === 'failed' ? { action: { type: 'tell', personName: item.person_name, chatName: item.chat_name, draft: item.text } } : {}
  );
  return true;
}
