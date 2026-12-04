import { useEffect, useState } from 'react';
import { api, type Routine, type SocialPreferences } from '../api';
import { AddRoutineModal } from '../components/AddRoutineModal';

const DAY_LABEL: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

function PreferenceGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={`rounded-full border px-3 py-1.5 text-xs ${
              value === opt.value ? 'border-violet-400 dark:border-violet-500 bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Settings() {
  const [prefs, setPrefs] = useState<SocialPreferences>({});
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [showAddRoutine, setShowAddRoutine] = useState(false);
  const [saved, setSaved] = useState(false);

  async function refresh() {
    const [p, r] = await Promise.all([api.getPreferences(), api.routines()]);
    setPrefs(p.preferences);
    setRoutines(r);
  }

  useEffect(() => {
    refresh();
  }, []);

  async function save(next: SocialPreferences) {
    setPrefs(next);
    await api.savePreferences(next, true);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  async function deleteRoutine(id: number) {
    if (!window.confirm('Delete this routine? Future occurrences will be removed from your calendar.')) return;
    await api.deleteRoutine(id);
    refresh();
  }

  return (
    <div className="mx-auto max-w-2xl space-y-8 p-4 lg:max-w-4xl lg:px-8 lg:py-0">
      <section>
        <div className="mb-1 text-lg font-medium text-gray-900 dark:text-gray-100">Your social preferences</div>
        <div className="mb-4 text-xs text-gray-500 dark:text-gray-400">
          A starting point the app keeps adapting from your actual ratings — never a fixed label. Update this
          anytime.
        </div>

        <PreferenceGroup
          label="Socializing usually leaves me feeling..."
          value={prefs.socialEnergy}
          onChange={(v) => save({ ...prefs, socialEnergy: v })}
          options={[
            { value: 'energized', label: 'Energized' },
            { value: 'balanced', label: 'Depends on the situation' },
            { value: 'drained', label: 'Drained' },
          ]}
        />
        <PreferenceGroup
          label="Preferred group size"
          value={prefs.preferredGroupSize}
          onChange={(v) => save({ ...prefs, preferredGroupSize: v })}
          options={[
            { value: 'small', label: 'Small' },
            { value: 'medium', label: 'Medium' },
            { value: 'large', label: 'Large' },
            { value: 'no_preference', label: 'No preference' },
          ]}
        />
        <PreferenceGroup
          label="Given a free evening"
          value={prefs.outVsIn}
          onChange={(v) => save({ ...prefs, outVsIn: v })}
          options={[
            { value: 'out', label: 'Going out' },
            { value: 'in', label: 'Staying in' },
            { value: 'balanced', label: 'Either' },
          ]}
        />
        <PreferenceGroup
          label="How often you want to see people"
          value={prefs.socialFrequency}
          onChange={(v) => save({ ...prefs, socialFrequency: v })}
          options={[
            { value: 'daily', label: 'Most days' },
            { value: 'few_times_week', label: 'A few times a week' },
            { value: 'weekly', label: 'About weekly' },
            { value: 'few_times_month', label: 'A few times a month' },
            { value: 'rarely', label: 'Rarely' },
          ]}
        />
        <PreferenceGroup
          label="Last-minute plans"
          value={prefs.spontaneity}
          onChange={(v) => save({ ...prefs, spontaneity: v })}
          options={[
            { value: 'planner', label: "I'd rather plan ahead" },
            { value: 'spontaneous', label: 'I love spontaneity' },
            { value: 'mixed', label: 'A mix' },
          ]}
        />

        {saved && <div className="text-xs text-green-600 dark:text-green-400">Saved.</div>}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-lg font-medium text-gray-900 dark:text-gray-100">Daily routines & responsibilities</div>
          <button onClick={() => setShowAddRoutine(true)} className="text-sm font-medium text-violet-600 dark:text-violet-400">
            + Add routine
          </button>
        </div>
        <div className="mb-3 text-xs text-gray-500 dark:text-gray-400">
          Work, uni, commuting, chores, sleep — anything recurring. These show up on your calendar automatically
          and count against your energy, even on days that technically look free.
        </div>

        <div className="space-y-2">
          {routines.length === 0 && <div className="text-sm text-gray-500 dark:text-gray-400">No routines yet.</div>}
          {routines.map((r) => (
            <div key={r.id} className="flex items-center justify-between rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
              <div>
                <div className="font-medium text-gray-900 dark:text-gray-100">
                  {r.title}{' '}
                  <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] ${r.mandatory ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300' : 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'}`}>
                    {r.mandatory ? 'Mandatory' : 'Flexible'}
                  </span>
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {r.days_of_week
                    .split(',')
                    .map((d) => DAY_LABEL[d])
                    .join(', ')}{' '}
                  &middot; {r.start_time} &middot; {r.duration_hours}h &middot; {r.activity_type}
                </div>
              </div>
              <button onClick={() => deleteRoutine(r.id)} className="text-xs text-red-500 dark:text-red-400">
                Delete
              </button>
            </div>
          ))}
        </div>
      </section>

      {showAddRoutine && <AddRoutineModal onClose={() => setShowAddRoutine(false)} onCreated={refresh} />}
    </div>
  );
}
