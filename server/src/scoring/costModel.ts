import { db } from '../db/client.js';
import { traitCostAdjust } from '../people/traits.js';
import { getPreferences, type SocialPreferences } from '../routes/preferences.js';

export interface EventRow {
  id: number;
  title: string;
  start: string;
  end: string;
  activity_type: string;
  group_size: number;
  is_work: number;
  source: string;
  mandatory: number;
}

export interface CostPrediction {
  predictedCost: number;
  pDrained: number;
  confidence: number;
  explanation: string;
}

const DEFAULT_BASE_COST = 20; // % battery, used when a type has never been logged
const MESSAGE_ONLY_WEIGHT = 8; // max % a person's messaging signal alone can add/remove
const SOLO_ACTIVITY_TYPES = new Set([
  'uni', 'chores', 'gym', 'errands', 'commute', 'cooking', 'sleep', 'work',
  'walk', 'reading', 'nature', 'meditation', 'hobby', 'nap', 'alone', 'music', 'gaming',
]);

/** Activities that give energy back by default (negative cost). Your own ratings still
 * win: if gaming actually drains you, a couple of ratings will flip it. */
export const RECHARGING_TYPES = new Set(['sleep', 'nap', 'gym', 'walk', 'reading', 'nature', 'meditation', 'hobby', 'alone', 'music', 'gaming']);

// Per-type starting priors for activities that never fit the original social-event default
// well (a full workday or a night of sleep isn't "20% base x duration" the way a dinner
// is) — only used until real ratings exist, same as DEFAULT_BASE_COST, just type-aware.
const DEFAULT_BASE_COST_BY_TYPE: Record<string, number> = {
  sleep: -15, // recharging, not draining
  nap: -10,
  gym: -5,
  walk: -8,
  nature: -12,
  reading: -8,
  meditation: -10,
  hobby: -8,
  music: -6,
  gaming: -4,
  alone: -10, // deliberate me-time
  work: 15,
  cooking: 3,
  chores: 5,
  commute: 8,
  errands: 5,
};

function durationFactor(startIso: string, endIso: string): number {
  const hours = (new Date(endIso).getTime() - new Date(startIso).getTime()) / 3_600_000;
  // 1 hour events are the reference point; longer events cost proportionally more, but
  // with diminishing returns — capped so a full 8h workday or sleep block doesn't compute
  // as if it were 4-5x as draining as a 1h meeting (it isn't; most of the load is in
  // engaging at all, not literally every additional hour).
  return Math.min(0.5 + 0.5 * Math.max(hours, 0.25), 2.5);
}

/** Preferences are a continuously-adapting prior, never a fixed label — this multiplier
 * only touches genuinely social events (not solo chores/work/sleep), and its effect is a
 * gentle nudge the learned activity/person averages can and do outweigh with real data. */
function socialEnergyMultiplier(prefs: SocialPreferences): number {
  switch (prefs.socialEnergy) {
    case 'energized':
      return 0.85;
    case 'drained':
      return 1.2;
    default:
      return 1;
  }
}

function groupSizePreferenceMultiplier(prefs: SocialPreferences, groupSize: number): number {
  if (prefs.preferredGroupSize === 'small' && groupSize >= 4) return 1.25;
  if (prefs.preferredGroupSize === 'large' && groupSize <= 2) return 1.1; // craves more people, small groups feel flat
  return 1;
}

/** Planners pay a small premium for anything added on the fly; spontaneous people get a
 * small discount on the same, since the mismatch (or match) with their style is itself a
 * cost/benefit, independent of the activity. */
function spontaneityAdjustment(prefs: SocialPreferences, event: EventRow): number {
  const isUnplanned = event.source === 'manual' || event.source === 'voice';
  if (!isUnplanned) return 0;
  if (prefs.spontaneity === 'planner') return 4;
  if (prefs.spontaneity === 'spontaneous') return -3;
  return 0;
}

function contextAdjustment(event: EventRow, prefs: SocialPreferences): { delta: number; reasons: string[] } {
  let delta = 0;
  const reasons: string[] = [];
  const groupMultiplier = groupSizePreferenceMultiplier(prefs, event.group_size);

  if (event.group_size >= 6) {
    delta += 8 * groupMultiplier;
    reasons.push('large group (6+)');
  } else if (event.group_size >= 4) {
    delta += 3 * groupMultiplier;
    reasons.push('medium group');
  }
  const hour = new Date(event.start).getHours();
  if (hour >= 21) {
    delta += 4;
    reasons.push('late finish');
  }

  const spontaneity = spontaneityAdjustment(prefs, event);
  if (spontaneity !== 0) {
    delta += spontaneity;
    reasons.push(spontaneity > 0 ? 'unplanned, you prefer to plan ahead' : 'unplanned, which suits you');
  }

  return { delta, reasons };
}

/** Sums mandatory routine/responsibility hours already on the same calendar day before
 * this event starts — the "free on the calendar but already depleted" factor: a packed
 * day of mandatory commitments costs something extra even if the slot itself is open. */
function mandatoryLoadToday(event: EventRow): { extraCost: number; hoursSoFar: number } {
  const dayStart = new Date(event.start);
  dayStart.setHours(0, 0, 0, 0);

  const rows = db
    .prepare(
      `SELECT start, end FROM events
       WHERE mandatory = 1 AND id != ? AND start >= ? AND start < ?`
    )
    .all(event.id, dayStart.toISOString(), event.start) as { start: string; end: string }[];

  const hoursSoFar = rows.reduce((sum, r) => sum + (new Date(r.end).getTime() - new Date(r.start).getTime()) / 3_600_000, 0);

  let extraCost = 0;
  if (hoursSoFar >= 8) extraCost = 10;
  else if (hoursSoFar >= 6) extraCost = 6;
  else if (hoursSoFar >= 4) extraCost = 3;

  return { extraCost, hoursSoFar: Math.round(hoursSoFar * 10) / 10 };
}

export function getAttendeeIds(eventId: number): number[] {
  const rows = db
    .prepare('SELECT person_id FROM event_people WHERE event_id = ?')
    .all(eventId) as { person_id: number }[];
  return rows.map((r) => r.person_id);
}

export function predictEventCost(event: EventRow, attendeePersonIds: number[]): CostPrediction {
  const prefs = getPreferences();
  const baseRow = db
    .prepare('SELECT base_cost, n_events FROM activity_base_costs WHERE activity_type = ?')
    .get(event.activity_type) as { base_cost: number; n_events: number } | undefined;
  const base = baseRow?.base_cost ?? DEFAULT_BASE_COST_BY_TYPE[event.activity_type] ?? DEFAULT_BASE_COST;

  const duration = durationFactor(event.start, event.end);
  let cost = base * duration;
  const explanationParts = [`${event.activity_type} base ${base.toFixed(0)}% x ${duration.toFixed(1)}x duration`];

  // The social-energy prior only makes sense for things you do with other people.
  const isSocial = event.group_size > 1 || !SOLO_ACTIVITY_TYPES.has(event.activity_type);
  // Only scale costs, never recharge: a walk with a friend shouldn't recharge a
  // "people drain me" person *more* because of that preference.
  if (isSocial && cost > 0) {
    const multiplier = socialEnergyMultiplier(prefs);
    if (multiplier !== 1) {
      cost *= multiplier;
      explanationParts.push(`${multiplier < 1 ? 'energized-by-people' : 'prefers-solo-time'} preference`);
    }
  }

  let personConfidenceSum = 0;
  for (const personId of attendeePersonIds) {
    const score = db
      .prepare('SELECT w_cost, confidence, msg_score FROM person_scores WHERE person_id = ?')
      .get(personId) as { w_cost: number; confidence: number; msg_score: number } | undefined;
    if (score) {
      // Messaging signal nudges the learned weight by ~20%, per the spec...
      const nudged = score.w_cost * (1 + 0.2 * score.msg_score * -1);
      // ...and stands on its own when there are few/no shared events yet: someone you
      // eagerly text (msg_score -> +1) makes plans with them cheaper, someone you avoid
      // (-> -1) makes them costlier. Fades out as real ratings (confidence) accumulate.
      const fromMessages = -score.msg_score * MESSAGE_ONLY_WEIGHT * (1 - score.confidence);
      cost += nudged + fromMessages;
      personConfidenceSum += score.confidence;
      if (Math.abs(nudged) > 1) {
        explanationParts.push(`${nudged > 0 ? '+' : ''}${nudged.toFixed(0)}% from attendee`);
      }
      if (Math.abs(fromMessages) >= 1) {
        explanationParts.push(`${fromMessages > 0 ? '+' : ''}${fromMessages.toFixed(0)}% from how you message them`);
      }
    }
  }

  // Profile traits (stressful, warm, ...) learned from chats and ratings, or set by you.
  const traitAdj = traitCostAdjust(attendeePersonIds);
  if (traitAdj.delta !== 0) {
    cost += traitAdj.delta;
    explanationParts.push(traitAdj.reasons.join(', '));
  }

  const { delta, reasons } = contextAdjustment(event, prefs);
  cost += delta;
  if (reasons.length) explanationParts.push(reasons.join(', '));

  if (!event.mandatory) {
    const { extraCost, hoursSoFar } = mandatoryLoadToday(event);
    if (extraCost > 0) {
      cost += extraCost;
      explanationParts.push(`already ${hoursSoFar}h of commitments today`);
    }
  }

  const confidence = Math.min(
    1,
    ((baseRow?.n_events ?? 0) / 5) * 0.5 +
      (attendeePersonIds.length ? personConfidenceSum / attendeePersonIds.length : 0.5) * 0.5
  );

  // Rough probability of ending up "drained" (<=2 bars, i.e. cost >= 40% of a full battery)
  const pDrained = Math.max(0, Math.min(1, (cost - 20) / 40));

  return {
    predictedCost: Math.round(cost * 10) / 10,
    pDrained: Math.round(pDrained * 100) / 100,
    confidence: Math.round(confidence * 100) / 100,
    explanation: explanationParts.join('; '),
  };
}
