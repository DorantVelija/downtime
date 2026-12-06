// Talks to the Downtime server on your computer (same Wi-Fi). Every request carries the
// token from Settings → Phone app; without it the server refuses anything from the network.
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

export interface Pairing {
  url: string; // http://192.168.1.5:4000
  token: string;
}

const KEY = 'downtime.pairing';
let current: Pairing | null = null;

export const getPairing = () => current;

/** Auto-pairing while running from this computer in Expo Go: the address the phone used
 * to reach the dev server is the computer, and the token came from ../server/.pairing.json. */
function autoCandidates(): Pairing[] {
  const extra = (Constants.expoConfig?.extra as { downtime?: { token: string; port: number; hosts?: string[] } } | undefined)?.downtime;
  if (!extra?.token) return [];
  const port = extra.port ?? 4000;
  const hostUri = Constants.expoConfig?.hostUri ?? '';
  const devHost = hostUri.split(':')[0];
  const hosts = [devHost, ...(extra.hosts ?? [])].filter((h) => /^\d+\.\d+\.\d+\.\d+$/.test(h));
  return [...new Set(hosts)].map((h) => ({ url: `http://${h}:${port}`, token: extra.token }));
}

async function ping(p: Pairing): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3500);
    const r = await fetch(`${p.url}/api/health`, { headers: { 'x-downtime-token': p.token }, signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch {
    return false;
  }
}

/** Finds a working server: the saved pairing first, then the automatic ones. */
export async function connect(): Promise<Pairing | null> {
  const saved = await AsyncStorage.getItem(KEY);
  const list: Pairing[] = [];
  if (saved) {
    try {
      list.push(JSON.parse(saved) as Pairing);
    } catch {
      /* ignore */
    }
  }
  list.push(...autoCandidates());
  for (const p of list) {
    if (await ping(p)) {
      current = p;
      await AsyncStorage.setItem(KEY, JSON.stringify(p));
      return p;
    }
  }
  current = null;
  return null;
}

/** From the QR code ({"downtime":1,"url":"…","token":"…"}) or typed in. */
export async function pair(p: Pairing): Promise<boolean> {
  const clean = { url: p.url.trim().replace(/\/+$/, '').replace(/\/api$/, ''), token: p.token.trim() };
  if (!/^https?:\/\//.test(clean.url)) clean.url = `http://${clean.url}`;
  if (!(await ping(clean))) return false;
  current = clean;
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return true;
}

export async function unpair(): Promise<void> {
  current = null;
  await AsyncStorage.removeItem(KEY);
}

/** The server's spoken version of `text` (an ElevenLabs voice), as an MP3 URL with the token. */
export function speakUrl(text: string): string | null {
  return current ? `${current.url}/api/voice/speak?text=${encodeURIComponent(text)}&token=${encodeURIComponent(current.token)}` : null;
}

export async function request<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  if (!current) throw new Error('Not connected');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), init.timeoutMs ?? 20000);
  try {
    const r = await fetch(`${current.url}/api${path}`, {
      method: init.method ?? 'GET',
      headers: { 'Content-Type': 'application/json', 'x-downtime-token': current.token },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: ctl.signal,
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try {
        const j = (await r.json()) as { error?: string } & Partial<Overlap>;
        // 409 = a new plan would sit on top of another one (see server/src/events/overlap.ts).
        if (r.status === 409 && j.error === 'overlap' && j.clash) throw new OverlapError({ clash: j.clash, suggestion: j.suggestion ?? null });
        if (j.error) msg = j.error;
      } catch (e) {
        if (e instanceof OverlapError) throw e;
        /* not json */
      }
      throw new Error(msg);
    }
    return (await r.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

// ---- types: the same as the web app (client/src/api.ts) ---------------------------------

export interface Prediction {
  predictedCost: number;
  pDrained: number;
  confidence: number;
  explanation: string;
}

export interface EventWithPrediction {
  id: number;
  title: string;
  start: string;
  end: string;
  activity_type: string;
  group_size: number;
  is_work: number;
  mandatory: number;
  source: string;
  /** `fromChats`: from your WhatsApp chats; told on WhatsApp if you delete the plan. */
  attendees: { id: number; display_name: string; fromChats?: boolean }[];
  prediction: Prediction;
  rated: boolean;
  rating: { stars: number; batteryDelta: number; tags: string[]; description: string | null } | null;
  googleSync?: { pushed: boolean; error?: string };
}

export interface Willingness {
  score: number;
  label: 'Low' | 'Medium' | 'High';
}

export interface DayForecast {
  date: string;
  endOfDayBattery: number;
  overbooked: boolean;
  mandatoryHours: number;
  freeHours: number;
  willingness: Willingness;
}

export interface EnergySignals {
  selfReport: { level: number; at: string; hoursAgo: number } | null;
  scrollMinutesToday: number;
  lateNightMinutes: number;
  replySlowdown: number | null;
  beforeBedMinutes: number;
  wellness: {
    sleepHours: number | null;
    steps: number | null;
    activeMinutes: number | null;
    restingHr: number | null;
    hrv: number | null;
    phoneScreenMinutes: number | null;
    phoneBeforeBedMinutes: number | null;
    medicationTaken: number | null;
    medicationScheduled: number | null;
    cycleDay: number | null;
    cycleLength: number | null;
    sources: string[];
  };
  willingnessDelta: number;
  dayAdjust: { drain: number[]; willingness: number[] };
  body: BodyEffect[];
  cycleTracking: boolean;
  reasons: string[];
}

export interface BodyEffect {
  key: 'sleep' | 'steps' | 'heart' | 'hrv' | 'medication' | 'cycle' | 'screen';
  label: string;
  start: number;
  drain: number;
  willing: number;
  note: string;
}

export interface WeekPayload {
  signals: EnergySignals;
  modelBattery: number;
  batteryNow: number;
  forecast: DayForecast[];
  mood: { mood: string; reason: string };
  budget: { total: number; spent: number };
  commitments: { mandatory: number; optional: number };
}

export interface SocialPreferences {
  socialEnergy?: 'energized' | 'balanced' | 'drained';
  preferredGroupSize?: 'small' | 'medium' | 'large' | 'no_preference';
  outVsIn?: 'out' | 'in' | 'balanced';
  favoriteActivities?: string[];
  leastFavoriteActivities?: string[];
  socialFrequency?: 'daily' | 'few_times_week' | 'weekly' | 'few_times_month' | 'rarely';
  spontaneity?: 'planner' | 'spontaneous' | 'mixed';
  recoveryMethods?: string[];
  gender?: 'woman' | 'man' | 'nonbinary' | 'unspecified';
  /** For rain checks on outdoor recharge ideas (set via setWeatherCity). */
  weatherCity?: { name: string; lat: number; lon: number };
  cycleTracking?: boolean;
}

export interface Routine {
  id: number;
  title: string;
  activity_type: string;
  days_of_week: string; // CSV 'mon,wed,fri'
  start_time: string;
  duration_hours: number;
  mandatory: number;
  is_work: number;
  active: number;
}

export interface PersonScore {
  w_cost: number;
  w_enjoy: number;
  msg_score: number;
  n_events: number;
  confidence: number;
  personality_note: string | null;
}

export interface Person {
  id: number;
  display_name: string;
  relationship: string;
  confirmed_label: string | null;
  vibe: 'energizes' | 'dislike' | null;
  score: PersonScore | null;
}

export interface RankedPerson {
  id: number;
  display_name: string;
  relationship: string;
  w_cost: number;
  w_enjoy: number;
  n_events: number;
  confidence: number;
  msg_score?: number;
  source?: 'events' | 'messages';
}

export interface Rankings {
  chargers: RankedPerson[];
  drainers: RankedPerson[];
  funButDraining: RankedPerson[];
  quadrant: RankedPerson[];
}

export interface RecoveryBlock {
  id: number;
  after_event_id: number;
  after_title: string;
  start: string;
  end: string;
  status: 'proposed' | 'accepted' | 'declined';
  google_event_id: string | null;
  origin: 'auto' | 'suggested' | 'voice';
  overridden: number;
  reason: string | null;
  kind: 'after_event' | 'protect_day';
}

export interface AutopilotSettings {
  enabled: boolean;
  costThreshold: number;
  protectRedDays: boolean;
  pushToGoogle: boolean;
  autoFix: boolean;
}

export interface AutopilotRun {
  enabled: boolean;
  created: number;
  updated: number;
  removed: number;
  ranAt: string;
}

export interface AppNotification {
  id: number;
  kind: 'nudge' | 'autopilot' | 'briefing' | 'suggestion' | 'checkin';
  event_id: number | null;
  title: string;
  body: string | null;
  created_at: string;
  action: string | null; // JSON NotificationAction
}

export type NotificationAction =
  | { type: 'fix_week' }
  /** `messages`: what each person on the plan would get if you bring it back and tell them. */
  | { type: 'restore'; parkedId: number; date: string; start?: string; messages?: { name: string; text: string }[] }
  /** "We think this one cost you about 30%. Right?" — Yes saves it as the rating. */
  | { type: 'estimate'; eventId: number; batteryDelta: number; stars: number; cost: number }
  | { type: 'energy' }
  | { type: 'undo'; eventId: number; start: string; end: string }
  /** A plan with someone changed: the message to send them. */
  | { type: 'tell'; personName: string; chatName: string; draft: string; /** Waiting for WhatsApp Web to open. */ queued?: number }
  | { type: 'invite'; personName: string; draft: string; chatName?: string; free?: boolean; added?: boolean; start?: string; end?: string; sentAt?: string };

export interface FixProposal {
  eventId: number;
  title: string;
  action: 'shorten' | 'move' | 'cancel';
  fromDate: string;
  toDate?: string;
  newStart?: string;
  newEnd?: string;
  canApply: boolean;
  /** First names of the people on the plan: they get a message when you apply it. */
  people: string[];
  /** The exact message each of them gets: shown before you confirm. */
  messages: { name: string; text: string }[];
  impact: { date: string; before: number; after: number }[];
  summary: string;
}

/** A change the app made by itself (a solo plan), with where it was for Undo. */
export interface AutoFixed {
  message: string;
  eventId: number;
  start: string;
  end: string;
}

/** What's in the way when a new plan would sit on top of another one. */
export interface Overlap {
  clash: { id: number; title: string; start: string; end: string };
  suggestion: { start: string; end: string } | null;
}

/** Thrown by createEvent when the time is taken: offer `suggestion`, or retry with allow_overlap. */
export class OverlapError extends Error {
  constructor(public overlap: Overlap) {
    super(`Overlaps with ${overlap.clash.title}`);
  }
}

export interface FixPlan {
  before: DayForecast[];
  after: DayForecast[];
  redBefore: string[];
  redAfter: string[];
  proposals: FixProposal[];
  message: string;
}

export interface DayExplanation {
  date: string;
  label: string;
  startBattery: number;
  endBattery: number;
  overbooked: boolean;
  willingness: { score: number; label: string };
  mandatoryHours: number;
  freeHours: number;
  recoveryFromFreeTime: number;
  items: {
    id: number;
    title: string;
    start: string;
    end: string;
    cost: number;
    explanation: string;
    mandatory: boolean;
    routine: boolean;
    canChange: boolean;
  }[];
  blocks: { start: string; end: string; reason: string | null }[];
  /** Start + planEffect + restEffect = end (the battery stops at 0 and 100). */
  planEffect: number;
  restEffect: number;
  verdict: string;
  note: string | null;
  why: string[];
}

export interface ParkedPlan {
  id: number;
  title: string;
  activity_type: string;
  original_start: string;
  duration_min: number;
  reason: string | null;
  /** The best way back, with the message each person on it would get. */
  suggestion: { date: string; start: string; end?: string; after: number | null; messages?: { name: string; text: string }[] } | null;
}

export interface PersonProfile {
  id: number;
  display_name: string;
  relationship: string;
  confirmed_label: string | null;
  vibe: string | null;
  score: { w_cost: number; msg_score: number; n_events: number; confidence: number; personality_note: string | null } | null;
  traits: {
    effective: string[];
    auto: { trait: string; why: string }[];
    off: string[];
    all: { id: string; label: string; cost: number; buffer: boolean; tone: 'bad' | 'good' | 'neutral' }[];
  };
  chat: { messages: number; youStart: number; yourReplySpeed: string | null; theirReplyMin: number | null; tone: string[] } | null;
  effect: { meetupCost: number; vsAverage: number };
  history: { rated: number; avgBatteryDelta: number | null };
  upcoming: { id: number; title: string; start: string }[];
}

export interface PeopleOverview {
  averageMeetup: number;
  people: {
    id: number;
    display_name: string;
    relationship: string;
    traits: string[];
    learned: string[];
    meetupCost: number;
    vsAverage: number;
    needsBuffer: boolean;
    enjoy: number;
    ratedPlans: number;
    chatMessages: number;
    note: string | null;
  }[];
}

export interface WellnessInput {
  sleepHours?: number;
  phoneScreenMinutes?: number;
  phoneBeforeBedMinutes?: number;
  steps?: number;
  restingHr?: number;
  medicationTaken?: number;
  medicationScheduled?: number;
  cycleDay?: number;
}

export interface CommandResult {
  intent: string;
  reply: string;
  changed: boolean;
  awaitingConfirmation?: boolean;
}


const qs = (o: Record<string, string | undefined>) => {
  const parts = Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export const api = {
  week: () => request<WeekPayload>('/predictions/week'),
  events: (from?: string, to?: string) => request<EventWithPrediction[]>(`/events${qs({ from, to })}`),
  createEvent: (body: {
    title: string;
    start: string;
    end: string;
    activity_type?: string;
    group_size?: number;
    is_work?: boolean;
    person_ids?: number[];
    allow_overlap?: boolean;
  }) => request<EventWithPrediction>('/events', { method: 'POST', body }),
  deleteEvent: (eventId: number) =>
    request<{ ok: true; googleDeleted: boolean; googleError?: string; told?: string }>(`/events/${eventId}`, { method: 'DELETE' }),
  /** "Cancel plan": off the calendar (and Google), kept under Parked plans; people from your
   * chats on it are told it's cancelled. */
  cancelEvent: (eventId: number) => request<{ ok: boolean; message: string; told?: string }>(`/events/${eventId}/cancel`, { method: 'POST', body: {} }),
  /** "Don't send" a message still waiting for WhatsApp Web. ok: false if it already went. */
  cancelOutbox: (id: number) => request<{ ok: boolean }>(`/invites/outbox/${id}`, { method: 'DELETE' }),
  createPerson: (body: { display_name: string; relationship?: string }) => request<{ id: number }>('/people', { method: 'POST', body }),
  voiceDraftEvent: (transcript: string) =>
    request<{
      title: string;
      activityType: string;
      tags: string[];
      description: string;
      start: string;
      end: string;
      matchedPeople: { spokenName: string; personId: number | null; displayName: string | null }[];
    }>('/events/voice-draft', { method: 'POST', body: { transcript } }),
  rateEvent: (
    eventId: number,
    body: {
      stars: number;
      batteryDelta: number;
      tags?: string[];
      description?: string;
      drainPersonIds?: number[];
      highlightPersonIds?: number[];
      source?: 'manual' | 'voice';
      /** You confirmed the app's estimate with one tap. */
      inferred?: boolean;
    }
  ) => request<{ ok: true }>(`/events/${eventId}/rating`, { method: 'POST', body }),
  voiceCheckin: (eventId: number, transcript: string) =>
    request<{ stars: number; batteryDelta: number; tags: string[]; summary: string }>(`/events/${eventId}/voice-checkin`, {
      method: 'POST',
      body: { transcript },
    }),
  people: () => request<Person[]>('/people'),
  pendingPrompts: () => request<{ id: number; title: string; start?: string; estimate?: RatingEstimate | null }[]>('/pending-prompts'),
  recoveryBlocks: () => request<RecoveryBlock[]>('/recovery-blocks'),
  respondRecoveryBlock: (id: number, status: 'accepted' | 'declined') =>
    request<{ ok: true; googleError?: string }>(`/recovery-blocks/${id}/respond`, { method: 'POST', body: { status } }),
  logEnergy: (level: number) => request<EnergySignals & { followUp: string | null }>('/wellbeing/energy', { method: 'POST', body: { level } }),
  saveWellness: (input: WellnessInput) => request<EnergySignals>('/wellbeing/manual', { method: 'POST', body: input }),
  importInfo: () => request<{ token: string; urls: string[]; siriUrls: string[] }>('/wellbeing/import-info'),
  wellnessDemo: (scenario: 'rough' | 'normal' | 'great' | 'clear') => request<EnergySignals>('/wellbeing/demo', { method: 'POST', body: { scenario } }),
  demoStatus: () => request<DemoStatus>('/demo'),
  demoLoad: (friend?: string) => request<{ ok: boolean; message: string }>('/demo/load', { method: 'POST', body: { friend } }),
  demoClear: () => request<{ ok: boolean; message: string }>('/demo/clear', { method: 'POST', body: {} }),
  /** Backs up, wipes all app data and your own Google Calendar events, then loads the demo. */
  demoReset: (friend?: string) =>
    request<{ ok: boolean; message: string; backup: string }>('/demo/reset', { method: 'POST', body: { confirm: 'RESET', friend } }),
  peopleOverview: () => request<PeopleOverview>('/people/overview'),
  personProfile: (id: number) => request<PersonProfile>(`/people/${id}/profile`),
  setTrait: (id: number, trait: string, on: boolean) => request<unknown>(`/people/${id}/traits`, { method: 'PUT', body: { trait, on } }),
  fixWeek: () => request<FixPlan>('/plan/fix-week'),
  /** Makes the safe changes first (if that setting is on), then returns what's left. */
  fixWeekNow: () => request<FixPlan & { done: AutoFixed[] }>('/plan/fix-week', { method: 'POST' }),
  applyFix: (p: FixProposal) => request<{ ok: boolean; message: string; told?: string }>('/plan/apply', { method: 'POST', body: p }),
  explainDay: (date: string) => request<DayExplanation>(`/plan/day/${date}`),
  parked: () => request<ParkedPlan[]>('/plan/parked'),
  /** tell: also message the people on it with the new time. */
  restoreParked: (id: number, date?: string, tell = false) =>
    request<{ ok: boolean; message: string }>(`/plan/parked/${id}/restore`, { method: 'POST', body: { date, tell } }),
  recharge: () => request<RechargeInfo>('/plan/recharge'),
  setWeatherCity: (name: string) =>
    request<{ ok: boolean; city: { name: string; lat: number; lon: number } | null }>('/preferences/weather-city', { method: 'POST', body: { name } }),
  dropParked: (id: number) => request<{ ok: true }>(`/plan/parked/${id}`, { method: 'DELETE' }),
  dismissPrompt: (eventId: number) => request<{ ok: true }>(`/events/${eventId}/dismiss-prompt`, { method: 'POST' }),
  dismissAllPrompts: () => request<{ ok: true; dismissed: number }>('/events/dismiss-all-prompts', { method: 'POST' }),
  briefingNow: () => request<{ title: string; body: string }>('/notifications/briefing', { method: 'POST' }),
  voiceStatus: () => request<{ configured: boolean; assistantConfigured: boolean; transcribe?: boolean; speak?: boolean }>('/voice/status'),
  voiceCommand: (text: string) => request<CommandResult>('/voice/command', { method: 'POST', body: { text } }),
  transcribe: (audio: string, mimeType: string) => request<{ text: string }>('/voice/transcribe', { method: 'POST', body: { audio, mimeType }, timeoutMs: 45000 }),
  event: (eventId: number) => request<EventWithPrediction>(`/events/${eventId}`),
  resizeRecoveryBlock: (id: number, minutes: number) => request<RecoveryBlock>(`/recovery-blocks/${id}`, { method: 'PATCH', body: { minutes } }),
  autopilot: () => request<{ settings: AutopilotSettings; lastRun: AutopilotRun | null; upcomingBlocks: number }>('/autopilot'),
  saveAutopilot: (patch: Partial<AutopilotSettings>) =>
    request<{ settings: AutopilotSettings; lastRun: AutopilotRun }>('/autopilot', { method: 'PUT', body: patch }),
  undoFix: (a: { eventId: number; start: string; end: string }) => request<{ ok: boolean; message: string }>('/plan/undo', { method: 'POST', body: a }),
  /** Sends an invite reply from WhatsApp Web on the computer (through the extension). */
  sendInviteReply: (chatName: string, text: string, since?: string) =>
    request<{ ok: boolean; message: string }>('/invites/send', { method: 'POST', body: { chatName, text, since } }),
  acceptInvite: (personName: string, start: string, end: string) =>
    request<{ ok: boolean; message: string }>('/invites/accept', { method: 'POST', body: { personName, start, end } }),
  notifications: (after?: number) => request<AppNotification[]>(`/notifications${after !== undefined ? `?after=${after}` : ''}`),
  calendarStatus: () => request<{ configured: boolean; connected: boolean; email: string | null; lastSyncedAt: string | null }>('/calendar/status'),
  syncCalendar: () => request<{ synced: number }>('/calendar/sync', { method: 'POST', body: {} }),
  getPreferences: () => request<{ onboardingCompleted: boolean; preferences: SocialPreferences }>('/preferences'),
  savePreferences: (preferences: SocialPreferences, completeOnboarding?: boolean) =>
    // A new account's survey also builds the demo week on the server: give it time.
    request<{ ok: true; demo?: boolean }>('/preferences', { method: 'PUT', body: { preferences, completeOnboarding }, timeoutMs: completeOnboarding ? 180000 : undefined }),
  routines: () => request<Routine[]>('/routines'),
  createRoutine: (body: {
    title: string;
    activity_type: string;
    days_of_week: string[];
    start_time: string;
    duration_hours: number;
    mandatory: boolean;
    is_work: boolean;
  }) => request<{ id: number }>('/routines', { method: 'POST', body }),
  deleteRoutine: (id: number) => request<{ ok: true }>(`/routines/${id}`, { method: 'DELETE' }),
};

/** For the "Cancel?" / "Delete?" question: who from your chats gets a WhatsApp message that
 * it's cancelled (only for plans that haven't happened yet). '' if nobody. */
export function deleteTellsText(e: Pick<EventWithPrediction, 'start' | 'attendees'>): string {
  if (new Date(e.start) <= new Date()) return '';
  const names = e.attendees.filter((a) => a.fromChats).map((a) => a.display_name);
  if (!names.length) return '';
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${who} will get a WhatsApp message that it's cancelled.`;
}

/** "We think this one cost you about 30%. Right?" — from heart data during it and your
 * texting/scrolling afterwards. Saved as the rating only when you say yes. */
export interface RatingEstimate {
  eventId: number;
  cost: number;
  batteryDelta: number;
  stars: number;
  signals: string[];
  reasons: string[];
  question: string;
}

/** What the app learned about how you recharge, and the weather city. */
export interface RechargeInfo {
  globalRate: number;
  yours: { method: string; label: string }[];
  learned: { method: string; label: string; rate: number; effect: number; n: number }[];
  best: { method: string; label: string; rate: number; effect: number; n: number } | null;
  weatherCity: { name: string; lat: number; lon: number } | null;
}

/** Presentation demo data (Settings → Presentation demo). */
export interface DemoStatus {
  loaded: boolean;
  loadedAt: string | null;
  friend: string | null;
  /** The friend is a real WhatsApp chat (it gets real messages). */
  friendReal?: boolean;
  rain: boolean;
}
