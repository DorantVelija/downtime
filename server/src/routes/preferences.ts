import { Router } from 'express';
import { db } from '../db/client.js';

export const preferencesRouter = Router();

export interface SocialPreferences {
  socialEnergy?: 'energized' | 'balanced' | 'drained';
  preferredGroupSize?: 'small' | 'medium' | 'large' | 'no_preference';
  outVsIn?: 'out' | 'in' | 'balanced';
  favoriteActivities?: string[];
  leastFavoriteActivities?: string[];
  socialFrequency?: 'daily' | 'few_times_week' | 'weekly' | 'few_times_month' | 'rarely';
  spontaneity?: 'planner' | 'spontaneous' | 'mixed';
  recoveryMethods?: string[];
  /** Asked when you create your account. Only used to suggest cycle tracking. */
  gender?: 'woman' | 'man' | 'nonbinary' | 'unspecified';
  /** Menstrual-cycle effects on energy. Your choice, whatever the gender (off unless turned on). */
  cycleTracking?: boolean;
  /** For rain checks on outdoor recharge ideas. Only its coordinates go to the weather service. */
  weatherCity?: { name: string; lat: number; lon: number };
}

export function getPreferences(): SocialPreferences {
  const row = db.prepare('SELECT preferences FROM users WHERE id = 1').get() as { preferences: string };
  try {
    return JSON.parse(row.preferences) as SocialPreferences;
  } catch {
    return {};
  }
}

preferencesRouter.get('/', (_req, res) => {
  const row = db.prepare('SELECT onboarding_completed, preferences FROM users WHERE id = 1').get() as {
    onboarding_completed: number;
    preferences: string;
  };
  res.json({ onboardingCompleted: Boolean(row.onboarding_completed), preferences: JSON.parse(row.preferences) });
});

// PUT /api/preferences — used by both the onboarding quiz and Settings. Always treated as
// a prior the app keeps adapting, never a permanent label (see predictEventCost).
preferencesRouter.put('/', async (req, res) => {
  const { preferences, completeOnboarding } = req.body as { preferences: SocialPreferences; completeOnboarding?: boolean };
  // The quiz doesn't know about the weather city: keep it unless it's sent.
  const city = getPreferences().weatherCity;
  db.prepare('UPDATE users SET preferences = ?, onboarding_completed = onboarding_completed OR ? WHERE id = 1').run(
    JSON.stringify({ ...(city ? { weatherCity: city } : {}), ...(preferences ?? {}) }),
    completeOnboarding ? 1 : 0
  );
  // A new account just finished the survey: the demo week, built on these answers.
  let demo = false;
  if (completeOnboarding) {
    const { loadPendingDemo } = await import('../demo/presentation.js');
    demo = await loadPendingDemo().catch((err) => {
      console.warn('[demo] loading after the survey failed:', err instanceof Error ? err.message : err);
      return false;
    });
  }
  res.json({ ok: true, demo });
});

// POST /api/preferences/weather-city { name } — "Skopje" -> its coordinates, so an outdoor
// recharge idea is swapped when rain is expected. An empty name turns it off.
preferencesRouter.post('/weather-city', async (req, res) => {
  const name = String((req.body as { name?: string }).name ?? '').trim().slice(0, 80);
  const prefs = getPreferences();
  const save = () => db.prepare('UPDATE users SET preferences = ? WHERE id = 1').run(JSON.stringify(prefs));
  if (!name) {
    delete prefs.weatherCity;
    save();
    return res.json({ ok: true, city: null });
  }
  try {
    const { geocodeCity } = await import('../learning/weather.js');
    const hit = await geocodeCity(name);
    if (!hit) return res.status(404).json({ ok: false, error: `Couldn't find "${name}".` });
    prefs.weatherCity = { name: hit.country ? `${hit.name}, ${hit.country}` : hit.name, lat: hit.lat, lon: hit.lon };
    save();
    res.json({ ok: true, city: prefs.weatherCity });
  } catch {
    res.status(502).json({ ok: false, error: "Couldn't reach the weather service. Try again in a bit." });
  }
});
