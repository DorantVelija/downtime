// A person's profile in a few words: traits learned from how you two chat (WhatsApp
// extension) and how plans with them actually went (your ratings). You can add or switch
// off any trait; your choice always wins. Traits feed the cost of plans with that person
// and whether the autopilot protects time after seeing them.
import { db } from '../db/client.js';

export type Trait = 'stressful' | 'demanding' | 'draining' | 'distant' | 'warm' | 'energizing' | 'calming';

export const TRAITS: Record<Trait, { label: string; cost: number; buffer: boolean; tone: 'bad' | 'good' | 'neutral' }> = {
  stressful: { label: 'Stressful', cost: 10, buffer: true, tone: 'bad' },
  demanding: { label: 'Demanding', cost: 6, buffer: true, tone: 'bad' },
  draining: { label: 'Draining', cost: 8, buffer: true, tone: 'bad' },
  distant: { label: 'Distant', cost: 2, buffer: false, tone: 'neutral' },
  warm: { label: 'Warm', cost: -3, buffer: false, tone: 'good' },
  energizing: { label: 'Energizing', cost: -6, buffer: false, tone: 'good' },
  calming: { label: 'Calming', cost: -6, buffer: false, tone: 'good' },
};

export const ALL_TRAITS = Object.keys(TRAITS) as Trait[];

export interface AutoTrait {
  trait: Trait;
  why: string;
  /** Learned from your ratings: that cost is already in the person's learned weight, so the
   * trait itself adds nothing (otherwise it would count twice). */
  fromRatings?: boolean;
}

const parse = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

interface LatestStats {
  msgs_in: number;
  msgs_out: number;
  initiated: number;
  dry_ratio: number | null;
  enthusiasm: number | null;
  reply_speed_ratio: number | null;
  their_stress: number | null;
  their_warmth: number | null;
  their_requests: number | null;
  their_reply_min: number | null;
}

export function latestStats(personId: number): LatestStats | undefined {
  return db
    .prepare(
      `SELECT msgs_in, msgs_out, initiated, dry_ratio, enthusiasm, reply_speed_ratio, their_stress, their_warmth, their_requests, their_reply_min
       FROM message_stats WHERE person_id = ? ORDER BY id DESC LIMIT 1`
    )
    .get(personId) as LatestStats | undefined;
}

/** Re-derives the automatic traits from the latest chat numbers and rating history. */
export function refreshAutoTraits(personId: number): AutoTrait[] {
  const out: AutoTrait[] = [];
  const s = latestStats(personId);
  const score = db.prepare('SELECT w_cost, n_events, msg_score FROM person_scores WHERE person_id = ?').get(personId) as
    | { w_cost: number; n_events: number; msg_score: number }
    | undefined;

  if (s && s.msgs_in + s.msgs_out >= 8) {
    if ((s.their_stress ?? 0) >= 0.15) out.push({ trait: 'stressful', why: 'tense or urgent tone in their messages' });
    else if ((s.dry_ratio ?? 0) >= 0.45 && (s.reply_speed_ratio ?? 1) > 1.5)
      out.push({ trait: 'stressful', why: 'you reply slowly and briefly to them' });
    if ((s.their_requests ?? 0) >= 0.35 && s.initiated < 0.35) out.push({ trait: 'demanding', why: 'they start most chats, often with asks' });
    if ((s.their_warmth ?? 0) >= 0.2 && (s.enthusiasm ?? 0) >= 0.3) out.push({ trait: 'warm', why: 'warm, friendly back-and-forth' });
    if ((s.their_reply_min ?? 0) >= 240 && s.initiated > 0.65) out.push({ trait: 'distant', why: 'you reach out; they answer hours later' });
  }
  if (score) {
    if (score.n_events >= 2 && score.w_cost >= 10) out.push({ trait: 'draining', why: `plans with them cost you ~${Math.round(score.w_cost)}% extra`, fromRatings: true });
    if (score.n_events >= 2 && score.w_cost <= -5) out.push({ trait: 'energizing', why: 'plans with them leave you better off', fromRatings: true });
    else if (score.msg_score >= 0.45 && !out.some((t) => t.trait === 'energizing'))
      out.push({ trait: 'energizing', why: 'you text them eagerly' });
  }
  db.prepare('UPDATE people SET auto_traits = ? WHERE id = ?').run(JSON.stringify(out), personId);
  return out;
}

export interface PersonTraits {
  effective: Trait[];
  auto: AutoTrait[];
  manual: Trait[];
  off: Trait[];
}

export function traitsOf(personId: number): PersonTraits {
  const row = db.prepare('SELECT auto_traits, traits_manual, traits_off, vibe FROM people WHERE id = ?').get(personId) as
    | { auto_traits: string; traits_manual: string; traits_off: string; vibe: string | null }
    | undefined;
  const auto = parse<AutoTrait[]>(row?.auto_traits, []);
  const manual = parse<Trait[]>(row?.traits_manual, []);
  const off = parse<Trait[]>(row?.traits_off, []);
  // The old heart / block buttons ("vibe") are the same thing as these two traits.
  const fromVibe: Trait | null = row?.vibe === 'energizes' ? 'energizing' : row?.vibe === 'dislike' ? 'draining' : null;
  if (fromVibe && !manual.includes(fromVibe) && !off.includes(fromVibe)) manual.push(fromVibe);
  const effective = [...new Set([...auto.map((a) => a.trait).filter((t) => !off.includes(t)), ...manual])].filter((t) => t in TRAITS);
  return { effective, auto, manual, off };
}

/** Turn a trait on or off for a person (your choice beats the automatic one). */
export function setTrait(personId: number, trait: Trait, on: boolean): PersonTraits {
  const t = traitsOf(personId);
  let manual = t.manual.filter((x) => x !== trait);
  let off = t.off.filter((x) => x !== trait);
  const isAuto = t.auto.some((a) => a.trait === trait);
  if (on && !isAuto) manual = [...manual, trait];
  if (!on && isAuto) off = [...off, trait];
  db.prepare('UPDATE people SET traits_manual = ?, traits_off = ? WHERE id = ?').run(JSON.stringify(manual), JSON.stringify(off), personId);
  // Keep the legacy vibe column in step so it can't re-add a trait you just switched off.
  if (trait === 'energizing' || trait === 'draining') {
    db.prepare("UPDATE people SET vibe = NULL WHERE id = ? AND vibe = ?").run(personId, trait === 'energizing' ? 'energizes' : 'dislike');
  }
  return traitsOf(personId);
}

function nameOf(personId: number): string {
  return (db.prepare('SELECT display_name FROM people WHERE id = ?').get(personId) as { display_name: string } | undefined)?.display_name ?? 'them';
}

/** Extra cost for a plan with these people, with a reason per person. */
export function traitCostAdjust(personIds: number[]): { delta: number; reasons: string[] } {
  let delta = 0;
  const reasons: string[] = [];
  for (const id of personIds) {
    const t = traitsOf(id);
    const eff = t.effective;
    const learned = new Set(t.auto.filter((a) => a.fromRatings).map((a) => a.trait));
    const d = eff.reduce((s, x) => s + (learned.has(x) && !t.manual.includes(x) ? 0 : TRAITS[x].cost), 0);
    if (d !== 0) {
      delta += d;
      reasons.push(`${d > 0 ? '+' : ''}${d}% ${nameOf(id)} is ${eff.map((t) => TRAITS[t].label.toLowerCase()).join(', ')}`);
    }
  }
  return { delta, reasons };
}

/** If anyone at this plan has a "protect time after" trait, who and why. */
export function bufferReason(personIds: number[]): string | null {
  for (const id of personIds) {
    const t = traitsOf(id).effective.find((x) => TRAITS[x].buffer);
    if (t) return `${nameOf(id)} tends to be ${TRAITS[t].label.toLowerCase()} for you`;
  }
  return null;
}
