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
  attendees: { id: number; display_name: string }[];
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
  | { type: 'restore'; parkedId: number; date: string }
  | { type: 'energy' }
  | { type: 'undo'; eventId: number; start: string; end: string }
  | { type: 'invite'; personName: string; draft: string };

export interface FixProposal {
  eventId: number;
  title: string;
  action: 'shorten' | 'move' | 'cancel';
  fromDate: string;
  toDate?: string;
  newStart?: string;
  newEnd?: string;
  canApply: boolean;
  impact: { date: string; before: number; after: number }[];
  summary: string;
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
  why: string[];
}

export interface ParkedPlan {
  id: number;
  title: string;
  activity_type: string;
  original_start: string;
  duration_min: number;
  reason: string | null;
  suggestion: { date: string; start: string; after: number } | null;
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
  }) => request<EventWithPrediction>('/events', { method: 'POST', body: JSON.stringify(body) }),
  deleteEvent: (eventId: number) =>
    request<{ ok: true; googleDeleted: boolean; googleError?: string }>(`/events/${eventId}`, { method: 'DELETE' }),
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
  pendingPrompts: () => request<{ id: number; title: string }[]>('/pending-prompts'),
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
  peopleOverview: () => request<PeopleOverview>('/people/overview'),
  personProfile: (id: number) => request<PersonProfile>(`/people/${id}/profile`),
  setTrait: (id: number, trait: string, on: boolean) =>
    request<unknown>(`/people/${id}/traits`, { method: 'PUT', body: JSON.stringify({ trait, on }) }),
  fixWeek: () => request<FixPlan>('/plan/fix-week'),
  applyFix: (p: FixProposal) => request<{ ok: boolean; message: string }>('/plan/apply', { method: 'POST', body: JSON.stringify(p) }),
  explainDay: (date: string) => request<DayExplanation>(`/plan/day/${date}`),
  parked: () => request<ParkedPlan[]>('/plan/parked'),
  restoreParked: (id: number, date?: string) =>
    request<{ ok: boolean; message: string }>(`/plan/parked/${id}/restore`, { method: 'POST', body: JSON.stringify({ date }) }),
  dropParked: (id: number) => request<{ ok: true }>(`/plan/parked/${id}`, { method: 'DELETE' }),
  dismissPrompt: (eventId: number) => request<{ ok: true }>(`/events/${eventId}/dismiss-prompt`, { method: 'POST' }),
  dismissAllPrompts: () => request<{ ok: true; dismissed: number }>('/events/dismiss-all-prompts', { method: 'POST' }),
  briefingNow: () => request<{ title: string; body: string }>('/notifications/briefing', { method: 'POST' }),
  voiceStatus: () => request<{ configured: boolean; assistantConfigured: boolean }>('/voice/status'),
  voiceCommand: (text: string) => request<CommandResult>('/voice/command', { method: 'POST', body: JSON.stringify({ text }) }),
  event: (eventId: number) => request<EventWithPrediction>(`/events/${eventId}`),
  resizeRecoveryBlock: (id: number, minutes: number) =>
    request<RecoveryBlock>(`/recovery-blocks/${id}`, { method: 'PATCH', body: JSON.stringify({ minutes }) }),
  autopilot: () => request<{ settings: AutopilotSettings; lastRun: AutopilotRun | null; upcomingBlocks: number }>('/autopilot'),
  saveAutopilot: (patch: Partial<AutopilotSettings>) =>
    request<{ settings: AutopilotSettings; lastRun: AutopilotRun }>('/autopilot', { method: 'PUT', body: JSON.stringify(patch) }),
  undoFix: (a: { eventId: number; start: string; end: string }) =>
    request<{ ok: boolean; message: string }>('/plan/undo', { method: 'POST', body: JSON.stringify(a) }),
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
    request<{ ok: true }>('/preferences', { method: 'PUT', body: JSON.stringify({ preferences, completeOnboarding }) }),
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
