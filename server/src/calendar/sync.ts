import { google } from 'googleapis';
import { db } from '../db/client.js';
import { getAuthenticatedClient, markSynced } from './googleClient.js';
import { extractEventInfo } from '../llm/labeler.js';

interface GCalEvent {
  id: string;
  summary?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null } | null;
  location?: string | null;
  attendees?: { email?: string | null; displayName?: string | null; self?: boolean | null }[] | null;
  organizer?: { email?: string | null; self?: boolean | null } | null;
  extendedProperties?: { private?: Record<string, string> | null } | null;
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
 * attendees to people. Calendar events never overwrite a rating a user already gave. */
export async function syncGoogleCalendar(from: Date, to: Date): Promise<{ synced: number; removed: number }> {
  const client = getAuthenticatedClient();
  if (!client) throw new Error('Google Calendar not connected');

  const calendar = google.calendar({ version: 'v3', auth: client });
  const { data } = await calendar.events.list({
    calendarId: 'primary',
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 250,
  });

  const events = (data.items ?? []) as GCalEvent[];
  let synced = 0;
  const seenIds = new Set<string>();
  const ourBlockIds = new Set(
    (db.prepare('SELECT google_event_id FROM recovery_blocks WHERE google_event_id IS NOT NULL').all() as {
      google_event_id: string;
    }[]).map((r) => r.google_event_id)
  );

  for (const ev of events) {
    const start = ev.start?.dateTime ?? ev.start?.date;
    const end = ev.end?.dateTime ?? ev.end?.date;
    if (!start || !end || !ev.id) continue;
    if (ourBlockIds.has(ev.id) || ev.extendedProperties?.private?.[RECOVERY_MARKER_KEY]) continue;
    seenIds.add(ev.id);

    const title = ev.summary ?? '(untitled)';
    const attendees = (ev.attendees ?? []).filter((a) => a.email && !a.self);
    const extracted = await extractEventInfo(title);
    const isWork = Boolean(
      ev.organizer?.email && !ev.organizer.email.match(/gmail\.com$|outlook\.com$|yahoo\.com$|icloud\.com$/i)
    );

    const result = db
      .prepare(
        `INSERT INTO events (calendar_id, title, start, end, location, activity_type, group_size, is_work, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'calendar')
         ON CONFLICT(calendar_id) DO UPDATE SET
           title = excluded.title, start = excluded.start, end = excluded.end, location = excluded.location,
           group_size = excluded.group_size, is_work = excluded.is_work
         RETURNING id`
      )
      .get(
        ev.id,
        title,
        new Date(start).toISOString(),
        new Date(end).toISOString(),
        ev.location ?? null,
        extracted.activityType,
        attendees.length + 1,
        isWork ? 1 : 0
      ) as { id: number };

    const eventId = result.id;
    db.prepare('DELETE FROM event_people WHERE event_id = ?').run(eventId);
    for (const attendee of attendees) {
      const personId = resolvePersonIdByEmail(attendee.email!, attendee.displayName);
      db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)').run(eventId, personId);
    }

    synced += 1;
  }

  // Events deleted on Google's side disappear here too (only unrated ones; a rating is
  // the user's own data and stays). Any buffer the autopilot put after them is removed
  // from Google first, since the local row cascades away with the event.
  // The 250-result cap means a truncated page can't be trusted to mean "deleted".
  let removed = 0;
  if (!data.nextPageToken) {
    const candidates = db
      .prepare(
        `SELECT e.id, e.calendar_id FROM events e
         LEFT JOIN ratings r ON r.event_id = e.id
         WHERE e.source = 'calendar' AND e.start >= ? AND e.start <= ? AND r.event_id IS NULL`
      )
      .all(from.toISOString(), to.toISOString()) as { id: number; calendar_id: string }[];
    for (const row of candidates) {
      if (seenIds.has(row.calendar_id)) continue;
      await deleteBlocksOnGoogleForEvent(row.id);
      db.prepare('DELETE FROM events WHERE id = ?').run(row.id);
      removed += 1;
    }
  }

  markSynced();
  return { synced, removed };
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
