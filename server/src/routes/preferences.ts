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
preferencesRouter.put('/', (req, res) => {
  const { preferences, completeOnboarding } = req.body as { preferences: SocialPreferences; completeOnboarding?: boolean };
  db.prepare('UPDATE users SET preferences = ?, onboarding_completed = onboarding_completed OR ? WHERE id = 1').run(
    JSON.stringify(preferences ?? {}),
    completeOnboarding ? 1 : 0
  );
  res.json({ ok: true });
});
