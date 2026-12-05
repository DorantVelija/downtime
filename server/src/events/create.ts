import { db } from '../db/client.js';
import type { EventRow } from '../scoring/costModel.js';
import { isGoogleConnected } from '../calendar/googleClient.js';
import { pushEventToGoogle } from '../calendar/sync.js';

export interface NewEventInput {
  title: string;
  start: string;
  end: string;
  activity_type?: string;
  group_size?: number;
  is_work?: boolean;
  person_ids?: number[];
}

/** One path for every way an event gets added (form, speak-to-add, voice command):
 * store it, link people, mirror it to Google Calendar if connected. */
export async function createEventRecord(input: NewEventInput): Promise<{ row: EventRow; googleSync: { pushed: boolean; error?: string } }> {
  const { title, start, end, activity_type, group_size, is_work, person_ids } = input;
  const result = db
    .prepare(
      `INSERT INTO events (title, start, end, activity_type, group_size, is_work, source)
       VALUES (?, ?, ?, ?, ?, ?, 'manual')`
    )
    .run(title, start, end, activity_type ?? 'meeting', group_size ?? (person_ids?.length ?? 0) + 1, is_work ? 1 : 0);

  const eventId = Number(result.lastInsertRowid);
  for (const personId of person_ids ?? []) {
    db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)').run(eventId, personId);
  }

  let googleSync: { pushed: boolean; error?: string } = { pushed: false };
  if (isGoogleConnected()) {
    try {
      const googleEventId = await pushEventToGoogle({ title, start, end });
      db.prepare('UPDATE events SET calendar_id = ? WHERE id = ?').run(googleEventId, eventId);
      googleSync = { pushed: true };
    } catch (err) {
      googleSync = { pushed: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as EventRow;
  return { row, googleSync };
}

/** Finds people by spoken name, creating anyone new (voice = no confirm form). */
export function resolveOrCreatePeople(names: string[], match: (name: string) => { id: number } | null): number[] {
  const ids: number[] = [];
  for (const name of names) {
    const existing = match(name);
    if (existing) {
      ids.push(existing.id);
    } else {
      const result = db.prepare('INSERT INTO people (display_name) VALUES (?)').run(name);
      ids.push(Number(result.lastInsertRowid));
    }
  }
  return [...new Set(ids)];
}
