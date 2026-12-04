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

export interface WeekPayload {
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
  voiceStatus: () => request<{ configured: boolean }>('/voice/status'),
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
  updateRoutine: (id: number, body: Partial<{ active: boolean }>) =>
    request<{ ok: true }>(`/routines/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteRoutine: (id: number) => request<{ ok: true }>(`/routines/${id}`, { method: 'DELETE' }),
};
