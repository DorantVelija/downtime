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
