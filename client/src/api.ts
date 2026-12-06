const BASE = '/api';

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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

export const api = {
  week: () => request<WeekPayload>('/predictions/week'),
  events: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    return request<EventWithPrediction[]>(`/events${qs.toString() ? `?${qs}` : ''}`);
  },
  createEvent: (body: {
    title: string;
    start: string;
    end: string;
    activity_type?: string;
    group_size?: number;
    is_work?: boolean;
    person_ids?: number[];
    allow_overlap?: boolean;
  }) =>
    request<EventWithPrediction>('/events', { method: 'POST', body: JSON.stringify(body) }).catch((err: Error) => {
      // 409 = it would sit on top of another plan (see server/src/events/overlap.ts).
      const m = /^409 (.*)$/s.exec(err.message);
      if (m) {
        const j = JSON.parse(m[1]) as Overlap & { error: string };
        throw new OverlapError({ clash: j.clash, suggestion: j.suggestion });
      }
      throw err;
    }),
  deleteEvent: (eventId: number) =>
    request<{ ok: true; googleDeleted: boolean; googleError?: string; told?: string }>(`/events/${eventId}`, { method: 'DELETE' }),
  /** "Cancel plan": off the calendar (and Google), kept under Parked plans; people from your
   * chats on it are told it's cancelled. */
  cancelEvent: (eventId: number) => request<{ ok: boolean; message: string; told?: string }>(`/events/${eventId}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
  /** "Don't send" a message still waiting for WhatsApp Web. ok: false if it already went. */
  cancelOutbox: (id: number) => request<{ ok: boolean }>(`/invites/outbox/${id}`, { method: 'DELETE' }),
  createPerson: (body: { display_name: string; relationship?: string }) =>
    request<{ id: number }>('/people', { method: 'POST', body: JSON.stringify(body) }),
  voiceDraftEvent: (transcript: string) =>
    request<{
      title: string;
      activityType: string;
      tags: string[];
      description: string;
      start: string;
      end: string;
      matchedPeople: { spokenName: string; personId: number | null; displayName: string | null }[];
    }>('/events/voice-draft', { method: 'POST', body: JSON.stringify({ transcript }) }),
  setVibe: (personId: number, vibe: 'energizes' | 'dislike' | null) =>
    request<{ ok: true }>(`/people/${personId}`, { method: 'PATCH', body: JSON.stringify({ vibe }) }),
  rateEvent: (
    eventId: number,
    body: {
      stars: number;
      batteryDelta: number;
      tags?: string[];
      description?: string;
      nextDayRecovery?: number;
      drainPersonIds?: number[];
      highlightPersonIds?: number[];
      source?: 'manual' | 'voice';
      /** You confirmed the app's estimate with one tap. */
      inferred?: boolean;
    }
  ) => request<{ ok: true }>(`/events/${eventId}/rating`, { method: 'POST', body: JSON.stringify(body) }),
  voiceCheckin: (eventId: number, transcript: string) =>
    request<{ stars: number; batteryDelta: number; tags: string[]; summary: string }>(
      `/events/${eventId}/voice-checkin`,
      { method: 'POST', body: JSON.stringify({ transcript }) }
    ),
  people: (relationship?: string) =>
    request<Person[]>(`/people${relationship ? `?relationship=${relationship}` : ''}`),
  rankings: () => request<Rankings>('/people/rankings'),
  pendingPrompts: () => request<{ id: number; title: string; start?: string; estimate?: RatingEstimate | null }[]>('/pending-prompts'),
  recoveryBlocks: () => request<RecoveryBlock[]>('/recovery-blocks'),
  respondRecoveryBlock: (id: number, status: 'accepted' | 'declined') =>
    request<{ ok: true; googleError?: string }>(`/recovery-blocks/${id}/respond`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  logEnergy: (level: number) =>
    request<EnergySignals & { followUp: string | null }>('/wellbeing/energy', { method: 'POST', body: JSON.stringify({ level }) }),
  saveWellness: (input: WellnessInput) => request<EnergySignals>('/wellbeing/manual', { method: 'POST', body: JSON.stringify(input) }),
  importInfo: () => request<{ token: string; urls: string[]; siriUrls: string[] }>('/wellbeing/import-info'),
  wellnessDemo: (scenario: 'rough' | 'normal' | 'great' | 'clear') =>
    request<EnergySignals>('/wellbeing/demo', { method: 'POST', body: JSON.stringify({ scenario }) }),
  demoStatus: () => request<DemoStatus>('/demo'),
  demoLoad: (friend?: string) => request<{ ok: boolean; message: string }>('/demo/load', { method: 'POST', body: JSON.stringify({ friend }) }),
  demoClear: () => request<{ ok: boolean; message: string }>('/demo/clear', { method: 'POST', body: JSON.stringify({}) }),
  /** Backs up, wipes all app data and your own Google Calendar events, then loads the demo. */
  demoReset: (friend?: string) =>
    request<{ ok: boolean; message: string; backup: string }>('/demo/reset', { method: 'POST', body: JSON.stringify({ confirm: 'RESET', friend }) }),
  peopleOverview: () => request<PeopleOverview>('/people/overview'),
  personProfile: (id: number) => request<PersonProfile>(`/people/${id}/profile`),
  setTrait: (id: number, trait: string, on: boolean) =>
    request<unknown>(`/people/${id}/traits`, { method: 'PUT', body: JSON.stringify({ trait, on }) }),
  fixWeek: () => request<FixPlan>('/plan/fix-week'),
  /** Makes the safe changes first (if that setting is on), then returns what's left. */
  fixWeekNow: () => request<FixPlan & { done: AutoFixed[] }>('/plan/fix-week', { method: 'POST' }),
  applyFix: (p: FixProposal) => request<{ ok: boolean; message: string; told?: string }>('/plan/apply', { method: 'POST', body: JSON.stringify(p) }),
  explainDay: (date: string) => request<DayExplanation>(`/plan/day/${date}`),
  parked: () => request<ParkedPlan[]>('/plan/parked'),
  /** tell: also message the people on it with the new time. */
  restoreParked: (id: number, date?: string, tell = false) =>
    request<{ ok: boolean; message: string }>(`/plan/parked/${id}/restore`, { method: 'POST', body: JSON.stringify({ date, tell }) }),
  recharge: () => request<RechargeInfo>('/plan/recharge'),
  setWeatherCity: (name: string) =>
    request<{ ok: boolean; city: { name: string; lat: number; lon: number } | null }>('/preferences/weather-city', { method: 'POST', body: JSON.stringify({ name }) }),
  dropParked: (id: number) => request<{ ok: true }>(`/plan/parked/${id}`, { method: 'DELETE' }),
  dismissPrompt: (eventId: number) => request<{ ok: true }>(`/events/${eventId}/dismiss-prompt`, { method: 'POST' }),
  dismissAllPrompts: () => request<{ ok: true; dismissed: number }>('/events/dismiss-all-prompts', { method: 'POST' }),
  briefingNow: () => request<{ title: string; body: string }>('/notifications/briefing', { method: 'POST' }),
  voiceStatus: () => request<{ configured: boolean; assistantConfigured: boolean; speak?: boolean }>('/voice/status'),
  voiceCommand: (text: string) => request<CommandResult>('/voice/command', { method: 'POST', body: JSON.stringify({ text }) }),
  event: (eventId: number) => request<EventWithPrediction>(`/events/${eventId}`),
  resizeRecoveryBlock: (id: number, minutes: number) =>
    request<RecoveryBlock>(`/recovery-blocks/${id}`, { method: 'PATCH', body: JSON.stringify({ minutes }) }),
  autopilot: () => request<{ settings: AutopilotSettings; lastRun: AutopilotRun | null; upcomingBlocks: number }>('/autopilot'),
  saveAutopilot: (patch: Partial<AutopilotSettings>) =>
    request<{ settings: AutopilotSettings; lastRun: AutopilotRun }>('/autopilot', { method: 'PUT', body: JSON.stringify(patch) }),
  undoFix: (a: { eventId: number; start: string; end: string }) =>
    request<{ ok: boolean; message: string }>('/plan/undo', { method: 'POST', body: JSON.stringify(a) }),
  /** Sends an invite reply from WhatsApp Web on this computer (through the extension). */
  sendInviteReply: (chatName: string, text: string, since?: string) =>
    request<{ ok: boolean; message: string }>('/invites/send', { method: 'POST', body: JSON.stringify({ chatName, text, since }) }),
  acceptInvite: (personName: string, start: string, end: string) =>
    request<{ ok: boolean; message: string }>('/invites/accept', { method: 'POST', body: JSON.stringify({ personName, start, end }) }),
  runAutopilot: () => request<AutopilotRun>('/autopilot/run', { method: 'POST' }),
  notifications: (after?: number) =>
    request<AppNotification[]>(`/notifications${after !== undefined ? `?after=${after}` : ''}`),
  calendarStatus: () =>
    request<{ configured: boolean; connected: boolean; email: string | null; lastSyncedAt: string | null }>(
      '/calendar/status'
    ),
  syncCalendar: () => request<{ synced: number }>('/calendar/sync', { method: 'POST', body: JSON.stringify({}) }),
  disconnectCalendar: () => request<{ ok: true }>('/calendar/disconnect', { method: 'POST' }),
  getPreferences: () => request<{ onboardingCompleted: boolean; preferences: SocialPreferences }>('/preferences'),
  savePreferences: (preferences: SocialPreferences, completeOnboarding?: boolean) =>
    request<{ ok: true; demo?: boolean }>('/preferences', { method: 'PUT', body: JSON.stringify({ preferences, completeOnboarding }) }),
  routines: () => request<Routine[]>('/routines'),
  createRoutine: (body: {
    title: string;
    activity_type: string;
    days_of_week: string[];
    start_time: string;
    duration_hours: number;
    mandatory: boolean;
    is_work: boolean;
  }) => request<{ id: number }>('/routines', { method: 'POST', body: JSON.stringify(body) }),
  updateRoutine: (id: number, body: Partial<{ active: boolean; mandatory: boolean }>) =>
    request<{ ok: true }>(`/routines/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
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
