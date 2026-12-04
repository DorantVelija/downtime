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
}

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
export async function syncGoogleCalendar(from: Date, to: Date): Promise<{ synced: number }> {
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

  for (const ev of events) {
    const start = ev.start?.dateTime ?? ev.start?.date;
    const end = ev.end?.dateTime ?? ev.end?.date;
    if (!start || !end || !ev.id) continue;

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

  markSynced();
  return { synced };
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
