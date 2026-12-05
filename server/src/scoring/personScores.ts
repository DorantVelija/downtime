import { db } from '../db/client.js';

const SHRINKAGE_K = 4; // pulls a person's weight toward 0 until ~4-5 events are logged

/** Recomputes a person's learned cost/enjoy weight from their rated events, with shrinkage
 * toward zero so one bad dinner doesn't brand someone a drainer after a single data point. */
export function recomputePersonScore(personId: number): void {
  const rows = db
    .prepare(
      `SELECT r.battery_delta, r.stars
       FROM ratings r
       JOIN event_people ep ON ep.event_id = r.event_id
       WHERE ep.person_id = ?`
    )
    .all(personId) as { battery_delta: number; stars: number }[];

  const n = rows.length;
  if (n === 0) return;

  const avgCost = rows.reduce((sum, r) => sum - r.battery_delta, 0) / n; // store as positive "drain"
  const avgEnjoy = rows.reduce((sum, r) => sum + r.stars, 0) / n;

  // Shrink toward 0 drain / neutral 3-star baseline when few logs exist.
  const shrinkFactor = n / (n + SHRINKAGE_K);
  const wCost = avgCost * shrinkFactor;
  const wEnjoy = (avgEnjoy - 3) * shrinkFactor;
  const confidence = Math.min(1, n / 5);

  db.prepare(
    `INSERT INTO person_scores (person_id, w_cost, w_enjoy, n_events, confidence, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(person_id) DO UPDATE SET
       w_cost = excluded.w_cost,
       w_enjoy = excluded.w_enjoy,
       n_events = excluded.n_events,
       confidence = excluded.confidence,
       updated_at = excluded.updated_at`
  ).run(personId, wCost, wEnjoy, n, confidence);
}

/** Recomputes the base cost for an activity type from all rated events of that type. */
export function recomputeActivityBaseCost(activityType: string): void {
  const rows = db
    .prepare(
      `SELECT r.battery_delta
       FROM ratings r
       JOIN events e ON e.id = r.event_id
       WHERE e.activity_type = ?`
    )
    .all(activityType) as { battery_delta: number }[];

  const n = rows.length;
  if (n === 0) return;
  const avgDrain = rows.reduce((sum, r) => sum - r.battery_delta, 0) / n;

  db.prepare(
    `INSERT INTO activity_base_costs (activity_type, base_cost, n_events)
     VALUES (?, ?, ?)
     ON CONFLICT(activity_type) DO UPDATE SET base_cost = excluded.base_cost, n_events = excluded.n_events`
  ).run(activityType, avgDrain, n);
}

/** Folds a messaging-signal snapshot into a person's msg_score (-1 avoidance .. +1 wanted). */
export function updateMessagingScore(personId: number, signals: {
  replySpeedRatio: number; // < 1 = faster than your usual
  initiationRatio: number; // share of conversations you start
  lengthRatio: number; // your avg length / theirs
  dryness: number; // 0..1
  enthusiasm: number; // 0..1
}): number {
  const fastBonus = (1 - Math.min(signals.replySpeedRatio, 2)) * 0.3;
  const initiationBonus = (signals.initiationRatio - 0.5) * 0.4;
  const effortBonus = (Math.min(signals.lengthRatio, 2) - 1) * 0.2;
  const drynessPenalty = -signals.dryness * 0.3;
  const enthusiasmBonus = signals.enthusiasm * 0.2;

  const score = Math.max(
    -1,
    Math.min(1, fastBonus + initiationBonus + effortBonus + drynessPenalty + enthusiasmBonus)
  );

  db.prepare(
    `INSERT INTO person_scores (person_id, msg_score, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(person_id) DO UPDATE SET msg_score = excluded.msg_score, updated_at = excluded.updated_at`
  ).run(personId, score);

  return score;
}
