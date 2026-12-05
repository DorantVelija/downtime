import { useState } from 'react';
import { api, type SocialPreferences } from '../api';
import { emitDataChanged } from '../appEvents';
import { Icon } from './Icon';

const GENDERS: { value: NonNullable<SocialPreferences['gender']>; label: string }[] = [
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
  { value: 'nonbinary', label: 'Non-binary' },
  { value: 'unspecified', label: 'Prefer not to say' },
];

const DEMOS = [
  { id: 'rough', icon: 'sentiment_dissatisfied', label: 'Rough day', hint: '4.8h sleep, high heart rate, a missed dose, lots of phone' },
  { id: 'normal', icon: 'sentiment_neutral', label: 'Normal day', hint: 'About your usual on everything' },
  { id: 'great', icon: 'sentiment_very_satisfied', label: 'Great day', hint: '8h+ sleep, 11k steps, calm heart' },
] as const;

/** Gender + cycle tracking, and demo health data to see what body signals do. */
export function BodySettings({ prefs, onSave }: { prefs: SocialPreferences; onSave: (p: SocialPreferences) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function demo(id: 'rough' | 'normal' | 'great' | 'clear') {
    setBusy(id);
    const s = await api.wellnessDemo(id);
    setBusy(null);
    emitDataChanged();
    setMsg(
      id === 'clear'
        ? 'Demo data removed.'
        : `Loaded. ${s.body.length} signals today; plans cost ${s.dayAdjust.drain[0] === 1 ? 'the usual' : s.dayAdjust.drain[0] > 1 ? `${Math.round((s.dayAdjust.drain[0] - 1) * 100)}% more` : `${Math.round((1 - s.dayAdjust.drain[0]) * 100)}% less`}. See the Week tab.`
    );
  }

  return (
    <section className="card">
      <div className="label mb-3 flex items-center gap-1.5">
        <Icon name="favorite" size={16} /> Body &amp; health
      </div>

      <div className="mb-1.5 text-sm">Gender</div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {GENDERS.map((g) => (
          <button
            key={g.value}
            onClick={() => onSave({ ...prefs, gender: g.value, cycleTracking: prefs.gender === undefined ? g.value === 'woman' : prefs.cycleTracking })}
            className={`rounded-full px-3 py-1.5 text-xs transition ${
              prefs.gender === g.value
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            {g.label}
          </button>
        ))}
      </div>

      <label className="mb-5 flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={Boolean(prefs.cycleTracking)}
          onChange={(e) => onSave({ ...prefs, cycleTracking: e.target.checked }).then(emitDataChanged)}
          className="mt-0.5 h-4 w-4 accent-neutral-900"
        />
        <span>
          <span className="block text-sm text-neutral-800 dark:text-neutral-200">Cycle tracking</span>
          <span className="block text-xs text-neutral-500 dark:text-neutral-400">
            Uses your cycle day (from Health or typed in) to adjust energy across the week. Off: cycle data is ignored.
          </span>
        </span>
      </label>

      <div className="mb-1 text-sm">Demo health data</div>
      <div className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
        Fills two weeks of sleep, steps, heart rate, medication{prefs.cycleTracking ? ', cycle' : ''} and screen time, so you can see how
        each one moves the battery, the drain rate and willingness. It replaces only earlier demo data, never real imports.
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {DEMOS.map((d) => (
          <button
            key={d.id}
            disabled={busy !== null}
            onClick={() => demo(d.id)}
            className="rounded-xl bg-neutral-50 p-3 text-left ring-1 ring-black/5 transition hover:bg-neutral-100 disabled:opacity-50 dark:bg-neutral-800/60 dark:ring-white/10 dark:hover:bg-neutral-800"
          >
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <Icon name={d.icon} size={18} /> {busy === d.id ? 'Loading…' : d.label}
            </div>
            <div className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{d.hint}</div>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between text-xs">
        <span className="text-emerald-600 dark:text-emerald-400">{msg}</span>
        <button disabled={busy !== null} onClick={() => demo('clear')} className="btn-ghost px-2 py-1 text-xs">
          <Icon name="delete" size={14} /> Remove demo data
        </button>
      </div>
    </section>
  );
}
