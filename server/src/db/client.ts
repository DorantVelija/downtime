import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DATABASE_PATH ?? path.join(__dirname, '../../data.sqlite');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
db.exec(schema);

/** Adds a column only if it's missing, so an existing data.sqlite created before the
 * autopilot work keeps working without needing to be deleted and re-seeded. */
function addColumnIfMissing(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Autopilot recovery blocks: who created the block, whether the user has overridden it
// (then the autopilot never touches it again), and the human-readable reason.
addColumnIfMissing('recovery_blocks', 'origin', "TEXT NOT NULL DEFAULT 'suggested'"); // 'auto' | 'suggested' | 'voice'
addColumnIfMissing('recovery_blocks', 'overridden', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('recovery_blocks', 'reason', 'TEXT');
addColumnIfMissing('recovery_blocks', 'kind', "TEXT NOT NULL DEFAULT 'after_event'"); // 'after_event' | 'protect_day'

// Reply speed vs your own usual (from the extension), kept per snapshot so "replying
// slower than usual across chats today" can be read as social fatigue.
addColumnIfMissing('message_stats', 'reply_speed_ratio', 'REAL');

// Person profile: traits learned from chats/ratings (auto), ones you added, ones you turned off.
addColumnIfMissing('people', 'auto_traits', "TEXT NOT NULL DEFAULT '[]'");
addColumnIfMissing('people', 'traits_manual', "TEXT NOT NULL DEFAULT '[]'");
addColumnIfMissing('people', 'traits_off', "TEXT NOT NULL DEFAULT '[]'");
// Their side of a chat, as numbers only (never text): stress/warmth/request share, their reply time.
addColumnIfMissing('message_stats', 'their_stress', 'REAL');
addColumnIfMissing('message_stats', 'their_warmth', 'REAL');
addColumnIfMissing('message_stats', 'their_requests', 'REAL');
addColumnIfMissing('message_stats', 'their_reply_min', 'REAL');

// Buttons on a notification (e.g. {"type":"restore","parkedId":3}), as JSON.
addColumnIfMissing('notifications', 'action', 'TEXT');
// Minutes per hour of day from the extension ({"23": 12, "0": 5}), for "scrolling before bed".
addColumnIfMissing('screen_time', 'hours', "TEXT NOT NULL DEFAULT '{}'");

// "Don't ask me about this one": dismissed events leave the unrated queue and get no nudge.
addColumnIfMissing('events', 'prompt_dismissed', 'INTEGER NOT NULL DEFAULT 0');
// Body signals beyond sleep/steps/heart: medication doses and cycle tracking.
addColumnIfMissing('wellness_daily', 'medication_taken', 'INTEGER');
addColumnIfMissing('wellness_daily', 'medication_scheduled', 'INTEGER');
addColumnIfMissing('wellness_daily', 'cycle_day', 'INTEGER');
addColumnIfMissing('wellness_daily', 'cycle_length', 'INTEGER');
// Google events: 1 if you organize it (your own), 0 if someone else does. Deleting your own
// tells the people from your chats; someone else cancelling theirs doesn't.
addColumnIfMissing('events', 'organizer_self', 'INTEGER');
// What each recovery block suggested ('nature' = a walk outside...), so the app can learn which
// recharge works for you, and 'rain' when the weather changed it.
addColumnIfMissing('recovery_blocks', 'method', 'TEXT');
// The routine's repeating event on Google Calendar (calendar/routineSync.ts).
addColumnIfMissing('routines', 'google_event_id', 'TEXT');
// Presentation demo data (demo/presentation.ts): removed again by "Clear demo data".
addColumnIfMissing('events', 'demo', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('people', 'demo', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('parked_plans', 'demo', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('routines', 'demo', 'INTEGER NOT NULL DEFAULT 0');
// The signed-in Google account, remembered across Disconnect: signing in with another one
// starts fresh (routes/calendar.ts).
try {
  const t = db.prepare('SELECT connected_email FROM google_tokens WHERE id = 1').get() as { connected_email: string | null } | undefined;
  if (t?.connected_email) db.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('account_email', ?)").run(t.connected_email);
} catch {
  // no tokens table yet
}
addColumnIfMissing('recovery_blocks', 'weather_note', 'TEXT');
// 1 = you confirmed the app's estimate with one tap ("We think this cost you ~30%. Right?").
addColumnIfMissing('ratings', 'inferred', 'INTEGER NOT NULL DEFAULT 0');
// Blocks made before the method was stored: read it from the reason ("Recharge idea: a nap.").
{
  const labels: Record<string, string> = {
    'alone time': 'alone_time',
    'a nap': 'sleep',
    'a workout': 'exercise',
    'a walk outside': 'nature',
    'a show or a game': 'screen_time',
    'something creative': 'creative',
  };
  const rows = db.prepare("SELECT id, reason FROM recovery_blocks WHERE method IS NULL AND reason LIKE '%Recharge idea: %'").all() as { id: number; reason: string }[];
  for (const r of rows) {
    const m = labels[(r.reason.match(/Recharge idea: ([^.(]+)/)?.[1] ?? '').trim()];
    if (m) db.prepare('UPDATE recovery_blocks SET method = ? WHERE id = ?').run(m, r.id);
  }
}

// One-time cleanup for databases hit by the old routine backfill bug: opening the Log tab
// materialized routines 30 days into the past (even before the routine existed), which
// filled the unrated queue with lectures/workdays nobody attended. Removes unrated routine
// occurrences dated before their routine was created, plus unrated leftovers of deleted
// routines. Rated occurrences are your data and are kept.
db.exec(`
  DELETE FROM events
  WHERE source = 'routine'
    AND id NOT IN (SELECT event_id FROM ratings)
    AND (
      routine_id IN (SELECT id FROM routines WHERE active = 0)
      OR start < (SELECT datetime(date(r.created_at)) FROM routines r WHERE r.id = events.routine_id)
    )
`);

// Work and uni are must-dos (routines keep their own Mandatory / Flexible setting). Before
// this only routines could be mandatory, so every plan from the calendar, the forms and the
// seed counted as optional ("Mandatory: 0h" everywhere). Applies to every way an event gets
// in, and once to the ones already there.
db.exec(`
  CREATE TRIGGER IF NOT EXISTS events_default_mandatory AFTER INSERT ON events
  WHEN NEW.mandatory = 0 AND NEW.source != 'routine' AND (NEW.is_work = 1 OR NEW.activity_type IN ('work', 'uni'))
  BEGIN UPDATE events SET mandatory = 1 WHERE id = NEW.id; END;
  CREATE TRIGGER IF NOT EXISTS events_default_mandatory_upd AFTER UPDATE OF is_work, activity_type ON events
  WHEN NEW.mandatory = 0 AND NEW.source != 'routine' AND (NEW.is_work = 1 OR NEW.activity_type IN ('work', 'uni'))
  BEGIN UPDATE events SET mandatory = 1 WHERE id = NEW.id; END;
`);
if (!db.prepare("SELECT 1 FROM app_settings WHERE key = 'mandatory_backfill_v1'").get()) {
  db.exec(`UPDATE events SET mandatory = 1 WHERE mandatory = 0 AND source != 'routine' AND (is_work = 1 OR activity_type IN ('work', 'uni'))`);
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('mandatory_backfill_v1', '1')").run();
}

// Repair, once: older Google syncs replaced the people on plans made in the app with Google's
// attendee list (always empty for those), so "Dinner with Ana" lost Ana. Relink from the title,
// only to people who already exist with exactly that name ("Jovan" also matches "Jovan (manager)").
if (!db.prepare("SELECT 1 FROM app_settings WHERE key = 'people_relink_v1'").get()) {
  const people = db.prepare('SELECT id, display_name FROM people').all() as { id: number; display_name: string }[];
  const find = (name: string) => {
    const n = name.trim().toLowerCase();
    return people.find((p) => {
      const d = p.display_name.trim().toLowerCase();
      return d === n || d.replace(/\s*\(.*\)$/, '') === n;
    });
  };
  const orphans = db
    .prepare(
      `SELECT id, title, group_size FROM events e
       WHERE source NOT IN ('calendar', 'routine') AND NOT EXISTS (SELECT 1 FROM event_people ep WHERE ep.event_id = e.id)`
    )
    .all() as { id: number; title: string; group_size: number }[];
  const link = db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)');
  const size = db.prepare('UPDATE events SET group_size = MAX(group_size, ?) WHERE id = ?');
  for (const e of orphans) {
    const m = /\bwith (.+)$/i.exec(e.title) ?? /^meet (.+)$/i.exec(e.title);
    if (!m) continue;
    const found = m[1].split(/,|\band\b|&/i).map((x) => x.trim()).filter(Boolean).map(find);
    if (!found.length || found.some((p) => !p)) continue; // all names known, or leave it alone
    for (const p of found) link.run(e.id, p!.id);
    size.run(found.length + 1, e.id);
  }
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('people_relink_v1', '1')").run();
}
