// "Wanna hang Friday at 7?" arriving on WhatsApp while Friday 7pm is recharge time (or a day
// already in the red): Downtime drafts a kind reply with a better time. Nothing is ever sent
// by itself. The extension puts the draft in the chat box and you press Enter, or you ignore
// it. "Go anyway" adds the plan, and the autopilot moves the recharge time around it.
//
// Only the one invite message is sent here (from the extension, to this local server), and
// it isn't stored: just used to read the day and time.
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

export interface InviteCheck {
  invite: boolean;
  personName: string;
  personId: number | null;
  when: { start: string; end: string; label: string } | null;
  /** Why it's a bad time, or null when you're free and have the energy. */
  conflict: 'recharge_time' | 'red_day' | 'low_energy' | null;
  explanation: string;
  predictedCost: number | null;
  dayEndsAt: number | null;
  alternative: { date: string; label: string; start: string } | null;
  draft: string | null;
}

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
  const t = normalizeSpoken(text);
  const person = matchPerson(personName);
  const first = (person?.display_name ?? personName).split(/\s+/)[0];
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

  let conflict: InviteCheck['conflict'] = null;
  let explanation: string;
  if (block) {
    conflict = 'recharge_time';
    explanation = `That's your recharge time (${new Date(block.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}–${new Date(block.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}).`;
  } else if (dayEnd !== null && dayEnd < 25) {
    conflict = 'red_day';
    explanation = `${dayWord(date)} would end around ${Math.max(0, dayEnd)}%.`;
  } else if (day && day.willingness.label === 'Low') {
    conflict = 'low_energy';
    explanation = `You'll probably not be up for more plans ${dayWord(date)}.`;
  } else {
    explanation = `You're free${dayEnd !== null ? `: ${dayWord(date)} would end around ${dayEnd}%` : ''}.`;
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
      if (after >= 45 && d.willingness.label !== 'Low' && !overlappingBlock(s, e)) {
        alternative = { date: d.date, label: `${dayWord(d.date)} ${partOfDay(s)}`, start: s.toISOString() };
        break;
      }
    }
  }

  // Warm, platonic, no over-explaining; never mentions batteries or anyone's "traits".
  let draft: string | null = null;
  if (conflict) {
    const dw = dayWord(date);
    const when = dw === 'today' ? (start.getHours() >= 17 ? 'tonight' : `this ${partOfDay(start)}`) : `${dw} ${partOfDay(start)}`;
    const why =
      conflict === 'recharge_time'
        ? `I've kept ${when} free to rest`
        : conflict === 'red_day'
          ? `${dw} is already a really full day for me`
          : `I'm pretty worn out ${when}`;
    draft = alternative
      ? `Hey ${first}! I'd love to, but ${why}. Could we do ${alternative.label} instead?`
      : `Hey ${first}! Thanks for asking, but ${why}. Can we find another time soon?`;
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
  };
}

/** Same check, and when it clashes also an in-app notification with the draft (Copy reply),
 * once per invite. */
export function checkInviteAndNotify(personName: string, text: string, sentAt?: string, key?: string): InviteCheck {
  const r = checkInvite(personName, text, sentAt);
  if (r.invite && r.conflict && r.draft) {
    notify('suggestion', `${r.personName} asked to meet ${r.when?.label ?? ''}`, `${r.explanation} Here's a reply you could send:`, {
      dedupeKey: `invite-${key ?? `${personName}-${r.when?.start}`}`,
      action: { type: 'invite', personName: r.personName, draft: r.draft },
    });
  }
  return r;
}

/** "Go anyway": add it to the calendar with them; the autopilot re-plans recharge time. */
export async function acceptInvite(personName: string, start: string, end: string, title?: string): Promise<{ ok: boolean; message: string }> {
  const person = matchPerson(personName);
  const name = person?.display_name ?? personName;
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
