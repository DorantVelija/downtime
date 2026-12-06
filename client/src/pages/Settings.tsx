import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { WellnessConnect } from '../components/WellnessConnect';
import { SiriConnect } from '../components/SiriConnect';
import { BodySettings } from '../components/BodySettings';
import { PhoneAppConnect } from '../components/PhoneAppConnect';
import { api, type AutopilotSettings, type Routine, type SocialPreferences } from '../api';
import { AddRoutineModal } from '../components/AddRoutineModal';
import { RechargeCard } from '../components/RechargeCard';
import { PresentationDemoCard } from '../components/PresentationDemoCard';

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
      <div className="mb-1.5 text-sm">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={`rounded-full px-3 py-1.5 text-xs transition ${
              value === opt.value
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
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
  const [autopilot, setAutopilot] = useState<AutopilotSettings | null>(null);
  const [autopilotMsg, setAutopilotMsg] = useState<string | null>(null);

  async function refresh() {
    const [p, r, a] = await Promise.all([api.getPreferences(), api.routines(), api.autopilot()]);
    setPrefs(p.preferences);
    setRoutines(r);
    setAutopilot(a.settings);
  }

  async function saveAutopilot(patch: Partial<AutopilotSettings>) {
    if (!autopilot) return;
    setAutopilot({ ...autopilot, ...patch });
    const result = await api.saveAutopilot(patch);
    setAutopilot(result.settings);
    const r = result.lastRun;
    setAutopilotMsg(
      result.settings.enabled
        ? `Saved. Autopilot re-ran: ${r.created} added, ${r.updated} moved, ${r.removed} removed.`
        : `Saved. Autopilot is off: ${r.removed} recharge block${r.removed === 1 ? '' : 's'} it added removed.`
    );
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
    <div className="mx-auto max-w-2xl px-4 pt-4 lg:max-w-3xl lg:px-8">
      <h1 className="mb-5 text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="space-y-4">
      <PresentationDemoCard />
      {autopilot && (
        <section className="card">
          <div className="label mb-3 flex items-center gap-1.5"><Icon name="shield_moon" size={16} /> Autopilot</div>

          {(
            [
              ['enabled', 'Protect recharge time', ''],
              ['autoFix', 'Fix overbooked days for me', 'Moves or shortens your own plans, with Undo. Never cancels without asking.'],
              ['protectRedDays', 'Keep evenings free on heavy days', ''],
              ['pushToGoogle', 'Add blocks to Google Calendar', ''],
            ] as const
          ).map(([key, label, hint]) => (
            <label key={key} className="mb-3 flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={autopilot[key]}
                onChange={(e) => saveAutopilot({ [key]: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-neutral-900"
              />
              <span>
                <span className="block text-sm text-neutral-800 dark:text-neutral-200">{label}</span>
                {hint && <span className="block text-xs text-neutral-500 dark:text-neutral-400">{hint}</span>}
              </span>
            </label>
          ))}

          <div className="mb-2 mt-4 text-sm text-neutral-700 dark:text-neutral-300">
            Buffer after anything draining <span className="font-medium">{autopilot.costThreshold}%+</span>
          </div>
          <input
            type="range"
            min={20}
            max={70}
            step={5}
            value={autopilot.costThreshold}
            onChange={(e) => setAutopilot({ ...autopilot, costThreshold: Number(e.target.value) })}
            onMouseUp={() => saveAutopilot({ costThreshold: autopilot.costThreshold })}
            onTouchEnd={() => saveAutopilot({ costThreshold: autopilot.costThreshold })}
            onKeyUp={() => saveAutopilot({ costThreshold: autopilot.costThreshold })}
            className="w-full accent-neutral-900"
          />
          <div className="flex justify-between text-[10px] text-neutral-400">
            <span>More</span>
            <span>Fewer</span>
          </div>
          {autopilotMsg && <div className="mt-2 text-xs text-green-600 dark:text-green-400">{autopilotMsg}</div>}
        </section>
      )}

      <RechargeCard />

      <BodySettings prefs={prefs} onSave={save} />

      <details className="card group">
        <summary className="flex cursor-pointer list-none items-center justify-between">
          <span className="label flex items-center gap-1.5"><Icon name="smartphone" size={16} /> Phone app</span>
          <Icon name="expand_more" className="text-neutral-400 transition group-open:rotate-180" />
        </summary>
        <div className="mt-4"><PhoneAppConnect /></div>
      </details>

      <details className="card group">
        <summary className="flex cursor-pointer list-none items-center justify-between">
          <span className="label flex items-center gap-1.5"><Icon name="record_voice_over" size={16} /> Siri</span>
          <Icon name="expand_more" className="text-neutral-400 transition group-open:rotate-180" />
        </summary>
        <div className="mt-4"><SiriConnect /></div>
      </details>

      <details className="card group">
        <summary className="flex cursor-pointer list-none items-center justify-between">
          <span className="label flex items-center gap-1.5"><Icon name="watch" size={16} /> Health &amp; screen time</span>
          <Icon name="expand_more" className="text-neutral-400 transition group-open:rotate-180" />
        </summary>
        <div className="mt-4"><WellnessConnect /></div>
      </details>

      <section className="card">
        <div className="label mb-3 flex items-center gap-1.5"><Icon name="tune" size={16} /> Preferences</div>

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

      <section className="card">
        <div className="mb-3 flex items-center justify-between">
          <span className="label flex items-center gap-1.5"><Icon name="event_repeat" size={16} /> Routines</span>
          <button onClick={() => setShowAddRoutine(true)} className="icon-btn h-8 w-8" title="Add routine">
            <Icon name="add" size={20} />
          </button>
        </div>

        <div className="space-y-2">
          {routines.length === 0 && <div className="text-sm text-neutral-500 dark:text-neutral-400">No routines yet.</div>}
          {routines.map((r) => (
            <div key={r.id} className="flex items-center justify-between rounded-xl bg-neutral-50 px-3 py-2.5 dark:bg-neutral-800/60">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  {r.title}
                  {!!r.mandatory && <Icon name="lock" size={14} className="text-neutral-400" />}
                </div>
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  {r.days_of_week
                    .split(',')
                    .map((d) => DAY_LABEL[d])
                    .join(', ')}{' '}
                  &middot; {r.start_time} &middot; {r.duration_hours}h
                </div>
              </div>
              <button onClick={() => deleteRoutine(r.id)} className="icon-btn h-8 w-8 hover:text-red-500" title="Delete">
                <Icon name="delete" size={18} />
              </button>
            </div>
          ))}
        </div>
      </section>

      </div>
      {showAddRoutine && <AddRoutineModal onClose={() => setShowAddRoutine(false)} onCreated={refresh} />}
    </div>
  );
}
