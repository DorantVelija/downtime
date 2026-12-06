// Routines on Google Calendar: each routine (uni Mon–Fri 9:00, work...) is one repeating
// Google event, not hundreds of single ones. Editing the routine updates it, deleting the
// routine removes it, and skipping one day ("no uni on Monday") removes that day there too.
// Sleep isn't put on the calendar. The pull sync ignores these, since the routine itself is
// already in the app.
import { google } from 'googleapis';
import { db } from '../db/client.js';
import { getAuthenticatedClient, isGoogleConnected } from './googleClient.js';

interface RoutineRow {
  id: number;
  title: string;
  activity_type: string;
  days_of_week: string;
  start_time: string;
  duration_hours: number;
  active: number;
  google_event_id: string | null;
}

const BYDAY: Record<string, string> = { mon: 'MO', tue: 'TU', wed: 'WE', thu: 'TH', fri: 'FR', sat: 'SA', sun: 'SU' };
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const pad = (n: number) => String(n).padStart(2, '0');
const localStamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
export const ROUTINE_MARKER_KEY = 'downtimeRoutine';

function statusOf(err: unknown): number | undefined {
  return (err as { response?: { status?: number } })?.response?.status ?? (err as { code?: number })?.code;
}

/** The first day from today that the routine runs on, at its time. */
function firstOccurrence(r: RoutineRow): { start: Date; end: Date } | null {
  const days = new Set(r.days_of_week.split(',').filter((d) => BYDAY[d]));
  if (days.size === 0) return null;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  while (!days.has(DAY_KEYS[d.getDay()])) d.setDate(d.getDate() + 1);
  const [h, m] = r.start_time.split(':').map(Number);
  d.setHours(h || 0, m || 0, 0, 0);
  return { start: d, end: new Date(d.getTime() + r.duration_hours * 3_600_000) };
}

function requestBody(r: RoutineRow, occ: { start: Date; end: Date }) {
  const byday = r.days_of_week
    .split(',')
    .map((d) => BYDAY[d])
    .filter(Boolean)
    .join(',');
  return {
    summary: r.title,
    description: 'A routine from Downtime. Change or remove it in the app (Settings → Routines).',
    start: { dateTime: localStamp(occ.start), timeZone: TZ },
    end: { dateTime: localStamp(occ.end), timeZone: TZ },
    recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${byday}`],
    transparency: 'opaque',
    extendedProperties: { private: { [ROUTINE_MARKER_KEY]: String(r.id) } },
  };
}

/** Puts the routine on Google (or updates it there). Removes it if it's off, or sleep. */
export async function pushRoutine(id: number): Promise<void> {
  const client = isGoogleConnected() ? getAuthenticatedClient() : null;
  if (!client) return;
  const r = db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as RoutineRow | undefined;
  if (!r) return;
  const occ = firstOccurrence(r);
  if (!r.active || r.activity_type === 'sleep' || !occ) return removeRoutineFromGoogle(id);
  const calendar = google.calendar({ version: 'v3', auth: client });
  if (r.google_event_id) {
    try {
      await calendar.events.patch({ calendarId: 'primary', eventId: r.google_event_id, requestBody: { ...requestBody(r, occ), status: 'confirmed' } });
      return;
    } catch (err) {
      const status = statusOf(err);
      if (status !== 404 && status !== 410) throw err;
    }
  }
  const { data } = await calendar.events.insert({ calendarId: 'primary', requestBody: requestBody(r, occ) });
  if (data.id) db.prepare('UPDATE routines SET google_event_id = ? WHERE id = ?').run(data.id, id);
}

export async function removeRoutineFromGoogle(id: number): Promise<void> {
  const r = db.prepare('SELECT google_event_id FROM routines WHERE id = ?').get(id) as { google_event_id: string | null } | undefined;
  if (!r?.google_event_id) return;
  const client = isGoogleConnected() ? getAuthenticatedClient() : null;
  if (!client) return;
  try {
    await google.calendar({ version: 'v3', auth: client }).events.delete({ calendarId: 'primary', eventId: r.google_event_id });
  } catch (err) {
    const status = statusOf(err);
    if (status !== 404 && status !== 410) throw err;
  }
  db.prepare('UPDATE routines SET google_event_id = NULL WHERE id = ?').run(id);
}

/** One day off ("no uni on Monday"): that day's instance goes from Google too. */
export async function skipRoutineDay(routineId: number, date: string): Promise<void> {
  const r = db.prepare('SELECT google_event_id FROM routines WHERE id = ?').get(routineId) as { google_event_id: string | null } | undefined;
  const client = r?.google_event_id && isGoogleConnected() ? getAuthenticatedClient() : null;
  if (!client || !r?.google_event_id) return;
  const calendar = google.calendar({ version: 'v3', auth: client });
  const from = new Date(`${date}T00:00:00`);
  const to = new Date(from.getTime() + 86_400_000);
  const { data } = await calendar.events.instances({ calendarId: 'primary', eventId: r.google_event_id, timeMin: from.toISOString(), timeMax: to.toISOString() });
  for (const inst of data.items ?? []) {
    if (inst.id) await calendar.events.delete({ calendarId: 'primary', eventId: inst.id }).catch(() => undefined);
  }
}

/** Every sync: routines not on Google yet (made before this existed, or while Google was
 * disconnected) are added. */
export async function pushMissingRoutines(): Promise<number> {
  const rows = db.prepare("SELECT id FROM routines WHERE active = 1 AND activity_type != 'sleep' AND google_event_id IS NULL").all() as { id: number }[];
  let pushed = 0;
  for (const { id } of rows) {
    try {
      await pushRoutine(id);
      pushed += 1;
    } catch (err) {
      console.warn('[routines] push to Google failed:', err instanceof Error ? err.message : err);
    }
  }
  return pushed;
}

/** Google ids of our routine series (the pull sync skips their instances). */
export function routineGoogleIds(): Set<string> {
  return new Set(
    (db.prepare('SELECT google_event_id FROM routines WHERE google_event_id IS NOT NULL').all() as { google_event_id: string }[]).map((r) => r.google_event_id)
  );
}

/** Fire-and-forget for request handlers. */
export function kickRoutineSync(fn: () => Promise<void>): void {
  fn().catch((err) => console.warn('[routines] Google update failed:', err instanceof Error ? err.message : err));
}
