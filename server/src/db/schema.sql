-- Single-user MVP: a single implicit user, so `users` is just one settings row.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT 'You',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  recovery_rate_per_hour REAL NOT NULL DEFAULT 3.0, -- % battery regained per hour alone
  weekly_budget REAL NOT NULL DEFAULT 250,
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  -- Quiz answers as JSON: starting personalization, not a fixed label. Re-takeable any
  -- time from Settings, and only ever a prior that learned data (person_scores,
  -- activity_base_costs) increasingly outweighs as events get rated.
  preferences TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  display_name TEXT NOT NULL,
  relationship TEXT NOT NULL DEFAULT 'private' CHECK (relationship IN ('work', 'private', 'family')),
  confirmed_label TEXT CHECK (confirmed_label IN ('wanted', 'obligation', 'avoidance')),
  -- Manual, explicit feeling you set yourself — independent of anything computed from
  -- events or messages. Lets "people who energize me" / "people I don't like" exist from
  -- day one, with zero events logged.
  vibe TEXT CHECK (vibe IN ('energizes', 'dislike')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS person_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('gcal', 'gmail', 'slack', 'telegram', 'whatsapp', 'manual')),
  handle TEXT NOT NULL,
  UNIQUE(source, handle)
);

-- Recurring everyday responsibilities (work, uni, commuting, chores, sleep, etc.) set once
-- and materialized into `events` for each matching day going forward, so the existing
-- prediction/battery pipeline treats them exactly like any other event.
CREATE TABLE IF NOT EXISTS routines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  activity_type TEXT NOT NULL DEFAULT 'other',
  days_of_week TEXT NOT NULL, -- CSV of 'mon'..'sun'
  start_time TEXT NOT NULL,   -- 'HH:MM', local time
  duration_hours REAL NOT NULL,
  mandatory INTEGER NOT NULL DEFAULT 1,
  is_work INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id TEXT UNIQUE,
  title TEXT NOT NULL,
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  location TEXT,
  activity_type TEXT NOT NULL DEFAULT 'meeting',
  group_size INTEGER NOT NULL DEFAULT 1,
  is_work INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('calendar', 'manual', 'seed', 'routine')),
  -- Set when this occurrence was materialized from a recurring routine; mandatory ones
  -- (from routines.mandatory) are what "available time but no energy" is checked against.
  routine_id INTEGER REFERENCES routines(id) ON DELETE CASCADE,
  mandatory INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_people (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  flag TEXT NOT NULL DEFAULT 'none' CHECK (flag IN ('drain', 'highlight', 'none')),
  PRIMARY KEY (event_id, person_id)
);

CREATE TABLE IF NOT EXISTS ratings (
  event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  battery_delta REAL NOT NULL CHECK (battery_delta BETWEEN -50 AND 30),
  tags TEXT NOT NULL DEFAULT '[]', -- JSON array
  description TEXT,
  voice_url TEXT,
  next_day_recovery INTEGER, -- 1-5, optional
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'voice')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS message_stats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'whatsapp',
  msgs_in INTEGER NOT NULL DEFAULT 0,
  msgs_out INTEGER NOT NULL DEFAULT 0,
  median_reply_min REAL,
  initiated INTEGER NOT NULL DEFAULT 0,
  avg_len_ratio REAL,
  dry_ratio REAL,
  enthusiasm REAL,
  formality REAL,
  sentiment REAL,
  unanswered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS person_scores (
  person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  w_cost REAL NOT NULL DEFAULT 0,       -- learned effect on battery cost
  w_enjoy REAL NOT NULL DEFAULT 0,      -- learned effect on enjoyment
  msg_score REAL NOT NULL DEFAULT 0,    -- -1 (avoidance) .. +1 (wanted)
  n_events INTEGER NOT NULL DEFAULT 0,
  confidence REAL NOT NULL DEFAULT 0,   -- 0..1
  personality_note TEXT,                -- LLM-derived blurb, rebuilt each scan, never raw text
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activity_base_costs (
  activity_type TEXT PRIMARY KEY,
  base_cost REAL NOT NULL,
  n_events INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS predictions (
  event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  predicted_cost REAL NOT NULL,
  p_drained REAL NOT NULL,
  confidence REAL NOT NULL,
  explanation TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recovery_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  after_event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  google_event_id TEXT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'declined'))
);

-- Single-user MVP: one row holding whichever Google account is connected.
CREATE TABLE IF NOT EXISTS google_tokens (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  scope TEXT,
  token_type TEXT,
  expiry_date INTEGER,
  connected_email TEXT,
  last_synced_at TEXT
);

INSERT OR IGNORE INTO users (id) VALUES (1);
