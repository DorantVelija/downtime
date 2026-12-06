import { google } from 'googleapis';
import { db } from '../db/client.js';
import { getAuthenticatedClient, markSynced } from './googleClient.js';
import { extractEventInfo } from '../llm/labeler.js';
import { peopleOf, askToTell, fromChats, tellPeople } from '../assistant/tellPeople.js';
import type { EventRow } from '../scoring/costModel.js';
import { pushMissingRoutines, routineGoogleIds, ROUTINE_MARKER_KEY } from './routineSync.js';

export interface GCalEvent {
  id: string;
  /** 'cancelled' = deleted (listed because of showDeleted). */
  status?: string | null;
  /** Last change on Google (for a deleted event: when it was deleted). */
  updated?: string | null;
  summary?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null } | null;
  location?: string | null;
  attendees?: { email?: string | null; displayName?: string | null; self?: boolean | null }[] | null;
  organizer?: { email?: string | null; self?: boolean | null } | null;
  extendedProperties?: { private?: Record<string, string> | null } | null;
  /** Set on each day of a repeating event (e.g. our routines). */
  recurringEventId?: string | null;
}

/** Marker put on every recovery block we push, so the pull sync never re-imports our own
 * buffers as if they were real (20%-drain) meetings. */
const RECOVERY_MARKER_KEY = 'socialBatteryRecovery';

function resolvePersonIdByEmail(email: string, displayName?: string | null): number {
  const identity = db
    .prepare("SELECT person_id FROM person_identities WHERE source = 'gcal' AND handle = ?")
    .get(email) as { person_id: number } | undefined;
  if (identity) return identity.person_id;

  // An email might already be known under another source (e.g. same handle used for gmail).
  const result = db.prepare('INSERT INTO people (display_name) VALUES (?)').run(displayName ?? email.split('@')[0]);
  const personId = Number(result.lastInsertRowid);
  db.prepare("INSERT INTO person_identities (person_id, source, handle) VALUES (?, 'gcal', ?)").run(personId, email);
  return personId;
}

/** Pulls events in [from, to], upserts them (keyed on the Google event id), and links
 * attendees to people. Calendar events never overwrite a rating a user already gave.
 * Then pushes the plans that exist here but not on Google yet (see pushMissingToGoogle). */
export async function syncGoogleCalendar(from: Date, to: Date): Promise<{ synced: number; removed: number; pushed: number }> {
  const paused = db.prepare("SELECT value FROM app_settings WHERE key = 'sync_paused_until'").get() as { value: string } | undefined;
  if (paused && Number(paused.value) > Date.now()) return { synced: 0, removed: 0, pushed: 0 }; // demo reset running
  const client = getAuthenticatedClient();
  if (!client) throw new Error('Google Calendar not connected');

  const calendar = google.calendar({ version: 'v3', auth: client });
  // Routines go up as repeating events first (their days are skipped when pulling below).
  await pushMissingRoutines();
  // Deleted events too (showDeleted): Google marks them 'cancelled', which is how a plan you
  // deleted in Google Calendar is told apart from one that's just outside this window (or
  // from another Google account). Up to 1,000 events.
  const events: GCalEvent[] = [];
  let pageToken: string | undefined;
  let complete = false;
  for (let page = 0; page < 4; page++) {
    const { data } = await calendar.events.list({
      calendarId: 'primary',
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: true,
      showDeleted: true,
      orderBy: 'startTime',
      maxResults: 250,
      pageToken,
    });
    events.push(...((data.items ?? []) as GCalEvent[]));
    pageToken = data.nextPageToken ?? undefined;
    if (!pageToken) {
      complete = true;
      break;
    }
  }

  const { synced, removed } = await applyGoogleList(events, complete, from, to);
  const { pushed } = await pushMissingToGoogle();
  markSynced();
  return { synced, removed, pushed };
}

/** Applies one sync's worth of Google events (split out so it can be tested without Google).
 * `complete`: the whole window was listed, so a missing event really is gone. */
export async function applyGoogleList(events: GCalEvent[], complete: boolean, from: Date, to: Date): Promise<{ synced: number; removed: number }> {
  let synced = 0;
  /** Google id -> when it was deleted on Google. */
  const deletedOnGoogle = new Map<string, number>();
  const seenIds = new Set<string>();
  const ourBlockIds = new Set(
    (db.prepare('SELECT google_event_id FROM recovery_blocks WHERE google_event_id IS NOT NULL').all() as {
      google_event_id: string;
    }[]).map((r) => r.google_event_id)
  );

  const routineIds = routineGoogleIds();
  for (const ev of events) {
    if (!ev.id || ourBlockIds.has(ev.id) || ev.extendedProperties?.private?.[RECOVERY_MARKER_KEY]) continue;
    // Our routines' days: the routine is already in the app.
    if (routineIds.has(ev.id) || (ev.recurringEventId && routineIds.has(ev.recurringEventId)) || ev.extendedProperties?.private?.[ROUTINE_MARKER_KEY]) continue;
    if (ev.status === 'cancelled') {
      deletedOnGoogle.set(ev.id, ev.updated ? Date.parse(ev.updated) : 0);
      continue;
    }
    if (await applyGoogleEvent(ev)) {
      seenIds.add(ev.id);
      synced += 1;
    }
  }

  // Events deleted on Google's side disappear here too (only unrated ones; a rating is
  // the user's own data and stays). Any buffer the autopilot put after them is removed
  // from Google first, since the local row cascades away with the event.
  //   - Google's own events: gone from the list (an incomplete list can't be trusted).
  //   - Plans made here and pushed to Google: only when Google says it was deleted.
  // If it was your plan and still ahead, the people on it from your chats hear about it:
  //   - deleted in the last 30 minutes (Google's own timestamp): told right away, like
  //     deleting it in the app;
  //   - deleted longer ago (the server was off, or it happened before this existed): you're
  //     asked first ("You deleted X. Tell Ana?"), since it may be old news by now.
  // Someone else cancelling their meeting tells nobody.
  let removed = 0;
  const removeLocal = async (row: EventRow & { organizer_self: number | null }, deletedAt?: number) => {
    const yours = row.source !== 'calendar' || row.organizer_self === 1;
    const people = yours && new Date(row.start) > new Date() ? fromChats(peopleOf(row.id)) : [];
    await deleteBlocksOnGoogleForEvent(row.id);
    db.prepare('DELETE FROM events WHERE id = ?').run(row.id);
    removed += 1;
    if (!people.length) return;
    if (deletedAt && Date.now() - deletedAt < 30 * 60_000) tellPeople(row, people, { kind: 'cancel' });
    else askToTell(row, people, { kind: 'cancel' });
  };
  if (complete) {
    const candidates = db
      .prepare(
        `SELECT e.* FROM events e
         LEFT JOIN ratings r ON r.event_id = e.id
         WHERE e.source = 'calendar' AND e.start >= ? AND e.start <= ? AND r.event_id IS NULL`
      )
      .all(from.toISOString(), to.toISOString()) as (EventRow & { calendar_id: string; organizer_self: number | null })[];
    for (const row of candidates) {
      if (seenIds.has(row.calendar_id)) continue;
      await removeLocal(row, deletedOnGoogle.get(row.calendar_id));
    }
  }
  if (deletedOnGoogle.size) {
    const pushedHere = db
      .prepare(
        `SELECT e.* FROM events e
         LEFT JOIN ratings r ON r.event_id = e.id
         WHERE e.source NOT IN ('calendar', 'routine') AND e.calendar_id IS NOT NULL AND r.event_id IS NULL`
      )
      .all() as (EventRow & { calendar_id: string; organizer_self: number | null })[];
    for (const row of pushedHere) if (deletedOnGoogle.has(row.calendar_id)) await removeLocal(row, deletedOnGoogle.get(row.calendar_id));
  }

  return { synced, removed };
}

/** One Google event into the local calendar. Returns false if it has no usable times.
 *
 * Events that came *from* Google (source 'calendar') take their people, size and work flag
 * from Google. Plans made here (or seeded) and pushed to Google keep their own: Google has
 * no attendees for them, and taking that would wipe who the plan is with.
 *
 * If one of your plans was moved on Google (you dragged it in Google Calendar), the people
 * on it get a "tell them?" notification with the message ready: nothing is sent until you
 * press Send. Plans someone else organizes aren't yours to announce, so those are skipped. */
export async function applyGoogleEvent(ev: GCalEvent): Promise<boolean> {
  const start = ev.start?.dateTime ?? ev.start?.date;
  const end = ev.end?.dateTime ?? ev.end?.date;
  if (!start || !end || !ev.id) return false;

  const title = ev.summary ?? '(untitled)';
  const attendees = (ev.attendees ?? []).filter((a) => a.email && !a.self);
  const extracted = await extractEventInfo(title);
  const isWork = Boolean(ev.organizer?.email && !ev.organizer.email.match(/gmail\.com$|outlook\.com$|yahoo\.com$|icloud\.com$/i));
  const before = db.prepare('SELECT id, title, start, end, activity_type, source FROM events WHERE calendar_id = ?').get(ev.id) as
    | { id: number; title: string; start: string; end: string; activity_type: string; source: string }
    | undefined;

  const result = db
    .prepare(
      `INSERT INTO events (calendar_id, title, start, end, location, activity_type, group_size, is_work, organizer_self, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'calendar')
       ON CONFLICT(calendar_id) DO UPDATE SET
         title = excluded.title, start = excluded.start, end = excluded.end, location = excluded.location,
         group_size = CASE WHEN events.source = 'calendar' THEN excluded.group_size ELSE events.group_size END,
         is_work = CASE WHEN events.source = 'calendar' THEN excluded.is_work ELSE events.is_work END,
         organizer_self = CASE WHEN events.source = 'calendar' THEN excluded.organizer_self ELSE events.organizer_self END
       RETURNING id, source`
    )
    .get(
      ev.id,
      title,
      new Date(start).toISOString(),
      new Date(end).toISOString(),
      ev.location ?? null,
      extracted.activityType,
      attendees.length + 1,
      isWork ? 1 : 0,
      ev.organizer ? (ev.organizer.self ? 1 : 0) : 1
    ) as { id: number; source: string };

  const eventId = result.id;
  if (result.source === 'calendar') {
    db.prepare('DELETE FROM event_people WHERE event_id = ?').run(eventId);
    for (const attendee of attendees) {
      const personId = resolvePersonIdByEmail(attendee.email!, attendee.displayName);
      db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)').run(eventId, personId);
    }
  }

  const newStart = new Date(start).toISOString();
  const moved = before && Math.abs(new Date(before.start).getTime() - new Date(newStart).getTime()) >= 60_000;
  const yours = result.source !== 'calendar' || ev.organizer?.self === true || !ev.organizer;
  if (moved && yours && new Date(newStart).getTime() > Date.now()) {
    const people = peopleOf(eventId);
    if (people.length) askToTell({ id: eventId, title, start: before.start, activity_type: before.activity_type }, people, { kind: 'move', newStart });
  }
  return true;
}

/** Plans in the app that aren't on Google Calendar yet (added while Google wasn't connected,
 * seeded, or a push that failed) go there now: from today on, not routines or sleep. Saved
 * with their Google id, so they're pushed once and the next pull recognizes them. Google
 * gets no attendees (that would email them invites): just "With Ana" in the description. */
export async function pushMissingToGoogle(
  push: (e: { title: string; start: string; end: string; location?: string | null; description?: string | null }) => Promise<string> = pushEventToGoogle
): Promise<{ pushed: number; failed: number }> {
  if (push === pushEventToGoogle && !getAuthenticatedClient()) return { pushed: 0, failed: 0 };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const rows = db
    .prepare(
      `SELECT id, title, start, end, location FROM events
       WHERE calendar_id IS NULL AND source NOT IN ('calendar', 'routine') AND activity_type != 'sleep' AND end >= ?
       ORDER BY start LIMIT 100`
    )
    .all(today.toISOString()) as { id: number; title: string; start: string; end: string; location: string | null }[];

  let pushed = 0;
  let failed = 0;
  for (const row of rows) {
    const people = peopleOf(row.id).map((p) => p.name);
    try {
      const googleId = await push({
        title: row.title,
        start: row.start,
        end: row.end,
        location: row.location,
        description: `${people.length ? `With ${people.join(', ')}. ` : ''}Added by Downtime.`,
      });
      db.prepare('UPDATE events SET calendar_id = ? WHERE id = ? AND calendar_id IS NULL').run(googleId, row.id);
      pushed += 1;
    } catch (err) {
      failed += 1;
      console.warn(`[calendar] couldn't add "${row.title}" to Google:`, err instanceof Error ? err.message : err);
    }
  }
  if (pushed) console.log(`[calendar] added ${pushed} plan${pushed === 1 ? '' : 's'} to Google Calendar that weren't there yet`);
  return { pushed, failed };
}

/** Removes the Google copies of every recovery block attached to an event (used right
 * before the event itself is deleted locally, which cascades the block rows away). */
export async function deleteBlocksOnGoogleForEvent(eventId: number): Promise<void> {
  const blocks = db
    .prepare('SELECT google_event_id FROM recovery_blocks WHERE after_event_id = ? AND google_event_id IS NOT NULL')
    .all(eventId) as { google_event_id: string }[];
  for (const b of blocks) {
    try {
      await deleteEventFromGoogle(b.google_event_id);
    } catch (err) {
      console.warn('[calendar] could not remove buffer from Google:', err instanceof Error ? err.message : err);
    }
  }
}

/** Creates an event on the user's real Google Calendar (primary) and returns its Google
 * event id so the caller can store it as our local event's calendar_id — that way the
 * next pull sync recognizes it as already-known instead of re-importing a duplicate. */
export async function pushEventToGoogle(event: {
  title: string;
  start: string;
  end: string;
  location?: string | null;
  description?: string | null;
  /** 'private' marks it so shared/delegated views of the calendar show only "Busy" —
   * used for recovery blocks, which are personal buffer time, not a real meeting. */
  visibility?: 'default' | 'private';
  /** Tags the Google event as one of our recovery blocks (see RECOVERY_MARKER_KEY). */
  isRecoveryBlock?: boolean;
}): Promise<string> {
  const client = getAuthenticatedClient();
  if (!client) throw new Error('Google Calendar not connected');

  const calendar = google.calendar({ version: 'v3', auth: client });
  const { data } = await calendar.events.insert({
    calendarId: 'primary',
    requestBody: {
      summary: event.title,
      location: event.location ?? undefined,
      description: event.description ?? undefined,
      visibility: event.visibility ?? 'default',
      transparency: 'opaque', // shows as Busy, so it actually blocks the time against new invites
      start: { dateTime: event.start },
      end: { dateTime: event.end },
      extendedProperties: event.isRecoveryBlock ? { private: { [RECOVERY_MARKER_KEY]: '1' } } : undefined,
    },
  });

  if (!data.id) throw new Error('Google did not return an event id');
  return data.id;
}

/** Deletes an event from the user's real Google Calendar. A 404/410 (already gone on
 * Google's side) is treated as success, not an error. */
export async function deleteEventFromGoogle(googleEventId: string): Promise<void> {
  const client = getAuthenticatedClient();
  if (!client) throw new Error('Google Calendar not connected');

  const calendar = google.calendar({ version: 'v3', auth: client });
  try {
    await calendar.events.delete({ calendarId: 'primary', eventId: googleEventId });
  } catch (err) {
    const status = (err as { code?: number; response?: { status?: number } })?.response?.status ?? (err as { code?: number })?.code;
    if (status === 404 || status === 410) return;
    throw err;
  }
}

/** Renames an event we pushed (a recovery block whose recharge idea changed). */
export async function updateEventTextOnGoogle(googleEventId: string, summary: string, description?: string): Promise<void> {
  const client = getAuthenticatedClient();
  if (!client) throw new Error('Google Calendar not connected');
  const calendar = google.calendar({ version: 'v3', auth: client });
  await calendar.events.patch({
    calendarId: 'primary',
    eventId: googleEventId,
    requestBody: { summary, ...(description !== undefined ? { description } : {}) },
  });
}

/** Moves/resizes an event we previously pushed (used when the autopilot or the user
 * changes a recovery block's time). */
export async function updateEventTimesOnGoogle(googleEventId: string, start: string, end: string): Promise<void> {
  const client = getAuthenticatedClient();
  if (!client) throw new Error('Google Calendar not connected');

  const calendar = google.calendar({ version: 'v3', auth: client });
  await calendar.events.patch({
    calendarId: 'primary',
    eventId: googleEventId,
    requestBody: { start: { dateTime: start }, end: { dateTime: end } },
  });
}
