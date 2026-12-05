import { db } from './client.js';
import { recomputePersonScore, recomputeActivityBaseCost, updateMessagingScore } from '../scoring/personScores.js';

function iso(daysAgo: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function isoFuture(daysAhead: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

console.log('[seed] clearing existing data...');
for (const table of [
  'ratings',
  'event_people',
  'events',
  'message_stats',
  'person_scores',
  'person_identities',
  'people',
  'activity_base_costs',
  'predictions',
  'recovery_blocks',
  'notifications',
]) {
  db.exec(`DELETE FROM ${table}`);
}

const people = [
  { name: 'Arbresha', relationship: 'private' as const },
  { name: 'Besart', relationship: 'private' as const },
  { name: 'Blerina', relationship: 'private' as const },
  { name: 'Jovan (manager)', relationship: 'work' as const },
  { name: 'Shpresa', relationship: 'family' as const },
  { name: 'Petar', relationship: 'work' as const },
];

const personIds: Record<string, number> = {};
for (const p of people) {
  const result = db.prepare('INSERT INTO people (display_name, relationship) VALUES (?, ?)').run(p.name, p.relationship);
  personIds[p.name] = Number(result.lastInsertRowid);
}

interface SeedEvent {
  title: string;
  daysAgo: number;
  startHour: number;
  durationHours: number;
  activityType: string;
  groupSize: number;
  isWork: boolean;
  attendees: string[];
  stars: number;
  batteryDelta: number;
  tags: string[];
  drain?: string;
  highlight?: string;
}

const history: SeedEvent[] = [
  { title: 'Dinner with Arbresha', daysAgo: 20, startHour: 19, durationHours: 2, activityType: 'dinner', groupSize: 2, isWork: false, attendees: ['Arbresha'], stars: 5, batteryDelta: -10, tags: ['Deep talk'], highlight: 'Arbresha' },
  { title: 'Dinner with Arbresha and Besart', daysAgo: 17, startHour: 19, durationHours: 3, activityType: 'dinner', groupSize: 3, isWork: false, attendees: ['Arbresha', 'Besart'], stars: 4, batteryDelta: -25, tags: ['Loud venue', 'Alcohol'] },
  { title: 'Team standup', daysAgo: 16, startHour: 9, durationHours: 0.5, activityType: 'meeting', groupSize: 5, isWork: true, attendees: ['Jovan (manager)', 'Petar'], stars: 3, batteryDelta: -5, tags: [] },
  { title: '1:1 with Jovan', daysAgo: 15, startHour: 14, durationHours: 1, activityType: 'meeting', groupSize: 2, isWork: true, attendees: ['Jovan (manager)'], stars: 2, batteryDelta: -18, tags: ['Had to perform'], drain: 'Jovan (manager)' },
  { title: "Besart's birthday party", daysAgo: 14, startHour: 20, durationHours: 4, activityType: 'party', groupSize: 12, isWork: false, attendees: ['Besart', 'Arbresha', 'Blerina'], stars: 5, batteryDelta: -45, tags: ['Loud venue', 'Alcohol', 'Ran late'] },
  { title: 'Call with Blerina', daysAgo: 13, startHour: 18, durationHours: 1, activityType: 'call', groupSize: 2, isWork: false, attendees: ['Blerina'], stars: 4, batteryDelta: 5, tags: ['Felt heard'], highlight: 'Blerina' },
  { title: 'Family lunch with Shpresa', daysAgo: 12, startHour: 13, durationHours: 2, activityType: 'family', groupSize: 4, isWork: false, attendees: ['Shpresa'], stars: 3, batteryDelta: -20, tags: ['Obligation', 'Small talk'], drain: 'Shpresa' },
  { title: 'Coffee with Arbresha', daysAgo: 10, startHour: 10, durationHours: 1, activityType: 'call', groupSize: 2, isWork: false, attendees: ['Arbresha'], stars: 5, batteryDelta: 10, tags: ['Deep talk'], highlight: 'Arbresha' },
  { title: 'Sprint planning', daysAgo: 9, startHour: 11, durationHours: 1.5, activityType: 'meeting', groupSize: 6, isWork: true, attendees: ['Jovan (manager)', 'Petar'], stars: 3, batteryDelta: -12, tags: [] },
  { title: 'Date', daysAgo: 8, startHour: 20, durationHours: 2.5, activityType: 'date', groupSize: 2, isWork: false, attendees: ['Blerina'], stars: 5, batteryDelta: 8, tags: ['Deep talk'], highlight: 'Blerina' },
  { title: 'Dinner with Arbresha and Besart', daysAgo: 6, startHour: 19, durationHours: 2.5, activityType: 'dinner', groupSize: 3, isWork: false, attendees: ['Arbresha', 'Besart'], stars: 4, batteryDelta: -22, tags: ['Loud venue'] },
  { title: '1:1 with Jovan', daysAgo: 5, startHour: 14, durationHours: 1, activityType: 'meeting', groupSize: 2, isWork: true, attendees: ['Jovan (manager)'], stars: 2, batteryDelta: -20, tags: ['Had to perform'], drain: 'Jovan (manager)' },
  { title: 'Family dinner with Shpresa', daysAgo: 4, startHour: 19, durationHours: 2, activityType: 'family', groupSize: 5, isWork: false, attendees: ['Shpresa'], stars: 3, batteryDelta: -18, tags: ['Obligation'], drain: 'Shpresa' },
  { title: 'Call with Blerina', daysAgo: 3, startHour: 18, durationHours: 1, activityType: 'call', groupSize: 2, isWork: false, attendees: ['Blerina'], stars: 5, batteryDelta: 12, tags: ['Felt heard'], highlight: 'Blerina' },
  { title: 'Team offsite', daysAgo: 1, startHour: 10, durationHours: 6, activityType: 'party', groupSize: 10, isWork: true, attendees: ['Jovan (manager)', 'Petar'], stars: 3, batteryDelta: -40, tags: ['Ran late', 'Loud venue'] },
  { title: 'Lecture at uni', daysAgo: 18, startHour: 9, durationHours: 2, activityType: 'uni', groupSize: 1, isWork: false, attendees: [], stars: 3, batteryDelta: -12, tags: [] },
  { title: 'Lecture at uni', daysAgo: 11, startHour: 9, durationHours: 2, activityType: 'uni', groupSize: 1, isWork: false, attendees: [], stars: 2, batteryDelta: -15, tags: [] },
  { title: 'Studying for exam', daysAgo: 7, startHour: 16, durationHours: 3, activityType: 'uni', groupSize: 1, isWork: false, attendees: [], stars: 2, batteryDelta: -18, tags: [] },
  { title: 'Chores at home', daysAgo: 19, startHour: 11, durationHours: 1.5, activityType: 'chores', groupSize: 1, isWork: false, attendees: [], stars: 3, batteryDelta: -5, tags: [] },
  { title: 'Grocery shopping', daysAgo: 9, startHour: 17, durationHours: 1, activityType: 'chores', groupSize: 1, isWork: false, attendees: [], stars: 3, batteryDelta: -3, tags: [] },
  { title: 'Gym session', daysAgo: 16, startHour: 18, durationHours: 1, activityType: 'gym', groupSize: 1, isWork: false, attendees: [], stars: 4, batteryDelta: 8, tags: [] },
  { title: 'Gym session', daysAgo: 9, startHour: 7, durationHours: 1, activityType: 'gym', groupSize: 1, isWork: false, attendees: [], stars: 4, batteryDelta: 6, tags: [] },
  { title: 'Bank + pharmacy errands', daysAgo: 13, startHour: 12, durationHours: 1, activityType: 'errands', groupSize: 1, isWork: false, attendees: [], stars: 2, batteryDelta: -8, tags: [] },
];

for (const e of history) {
  const start = iso(e.daysAgo, e.startHour);
  const end = iso(e.daysAgo, e.startHour + Math.floor(e.durationHours), (e.durationHours % 1) * 60);
  const result = db
    .prepare(
      `INSERT INTO events (title, start, end, activity_type, group_size, is_work, source) VALUES (?, ?, ?, ?, ?, ?, 'seed')`
    )
    .run(e.title, start, end, e.activityType, e.groupSize, e.isWork ? 1 : 0);
  const eventId = Number(result.lastInsertRowid);

  for (const name of e.attendees) {
    const flag = e.drain === name ? 'drain' : e.highlight === name ? 'highlight' : 'none';
    db.prepare('INSERT INTO event_people (event_id, person_id, flag) VALUES (?, ?, ?)').run(
      eventId,
      personIds[name],
      flag
    );
  }

  db.prepare(
    `INSERT INTO ratings (event_id, stars, battery_delta, tags, source) VALUES (?, ?, ?, ?, 'manual')`
  ).run(eventId, e.stars, e.batteryDelta, JSON.stringify(e.tags));
}

console.log('[seed] recomputing scores from history...');
for (const activityType of new Set(history.map((e) => e.activityType))) {
  recomputeActivityBaseCost(activityType);
}
for (const name of Object.keys(personIds)) {
  recomputePersonScore(personIds[name]);
}

// A bit of messaging-signal flavor so the People tab isn't empty before the extension runs.
updateMessagingScore(personIds['Arbresha'], { replySpeedRatio: 0.5, initiationRatio: 0.6, lengthRatio: 1.3, dryness: 0.1, enthusiasm: 0.8 });
updateMessagingScore(personIds['Blerina'], { replySpeedRatio: 0.4, initiationRatio: 0.55, lengthRatio: 1.5, dryness: 0.05, enthusiasm: 0.9 });
updateMessagingScore(personIds['Jovan (manager)'], { replySpeedRatio: 0.3, initiationRatio: 0.2, lengthRatio: 0.6, dryness: 0.4, enthusiasm: 0.1 });
updateMessagingScore(personIds['Shpresa'], { replySpeedRatio: 1.8, initiationRatio: 0.15, lengthRatio: 0.7, dryness: 0.5, enthusiasm: 0.2 });
updateMessagingScore(personIds['Besart'], { replySpeedRatio: 0.8, initiationRatio: 0.5, lengthRatio: 1.0, dryness: 0.2, enthusiasm: 0.6 });
updateMessagingScore(personIds['Petar'], { replySpeedRatio: 1.0, initiationRatio: 0.4, lengthRatio: 0.9, dryness: 0.3, enthusiasm: 0.4 });

// Upcoming events for the Week tab's forecast + demo "log it" flow.
interface UpcomingEvent {
  title: string;
  daysAhead: number;
  startHour: number;
  durationHours: number;
  activityType: string;
  groupSize: number;
  isWork: boolean;
  attendees: string[];
}

const upcoming: UpcomingEvent[] = [
  { title: 'Standup', daysAhead: 0, startHour: 9, durationHours: 0.5, activityType: 'meeting', groupSize: 5, isWork: true, attendees: ['Jovan (manager)', 'Petar'] },
  { title: 'Dinner with Arbresha and Besart', daysAhead: 0, startHour: 19, durationHours: 2.5, activityType: 'dinner', groupSize: 3, isWork: false, attendees: ['Arbresha', 'Besart'] },
  { title: 'Lecture at uni', daysAhead: 1, startHour: 9, durationHours: 2, activityType: 'uni', groupSize: 1, isWork: false, attendees: [] },
  { title: '1:1 with Jovan', daysAhead: 1, startHour: 14, durationHours: 1, activityType: 'meeting', groupSize: 2, isWork: true, attendees: ['Jovan (manager)'] },
  { title: 'Gym session', daysAhead: 2, startHour: 7, durationHours: 1, activityType: 'gym', groupSize: 1, isWork: false, attendees: [] },
  { title: 'Chores at home', daysAhead: 3, startHour: 11, durationHours: 1.5, activityType: 'chores', groupSize: 1, isWork: false, attendees: [] },
  { title: 'Call with Blerina', daysAhead: 2, startHour: 18, durationHours: 1, activityType: 'call', groupSize: 2, isWork: false, attendees: ['Blerina'] },
  { title: "Team offsite", daysAhead: 3, startHour: 10, durationHours: 6, activityType: 'party', groupSize: 10, isWork: true, attendees: ['Jovan (manager)', 'Petar'] },
  { title: 'Family dinner with Shpresa', daysAhead: 4, startHour: 19, durationHours: 2, activityType: 'family', groupSize: 5, isWork: false, attendees: ['Shpresa'] },
  { title: "Friend's wedding", daysAhead: 5, startHour: 15, durationHours: 6, activityType: 'party', groupSize: 40, isWork: false, attendees: ['Arbresha', 'Besart', 'Blerina'] },
  { title: 'Coffee with Arbresha', daysAhead: 6, startHour: 10, durationHours: 1, activityType: 'call', groupSize: 2, isWork: false, attendees: ['Arbresha'] },
];

for (const e of upcoming) {
  const start = isoFuture(e.daysAhead, e.startHour);
  const end = isoFuture(e.daysAhead, e.startHour + Math.floor(e.durationHours), (e.durationHours % 1) * 60);
  const result = db
    .prepare(
      `INSERT INTO events (title, start, end, activity_type, group_size, is_work, source) VALUES (?, ?, ?, ?, ?, ?, 'seed')`
    )
    .run(e.title, start, end, e.activityType, e.groupSize, e.isWork ? 1 : 0);
  const eventId = Number(result.lastInsertRowid);
  for (const name of e.attendees) {
    db.prepare('INSERT INTO event_people (event_id, person_id, flag) VALUES (?, ?, ?)').run(
      eventId,
      personIds[name],
      'none'
    );
  }
}

console.log(`[seed] done: ${history.length} past events, ${upcoming.length} upcoming, ${people.length} people.`);
