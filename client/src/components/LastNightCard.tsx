import { useState } from 'react';
import { api, type BodyEffect, type EnergySignals } from '../api';
import { Icon } from './Icon';

const ICON: Record<BodyEffect['key'], string> = {
  sleep: 'bedtime',
  steps: 'directions_walk',
  heart: 'monitor_heart',
  hrv: 'ecg_heart',
  medication: 'medication',
  cycle: 'water_drop',
  screen: 'smartphone',
};

const tone = (e: BodyEffect) => {
  const score = e.start + e.willing - (e.drain - 1) * 60;
  return score < -1 ? 'text-red-500' : score > 1 ? 'text-emerald-500' : 'text-neutral-400';
};

function Effect({ e }: { e: BodyEffect }) {
  const parts = [
    e.start !== 0 && `${e.start > 0 ? '+' : ''}${e.start}% battery`,
    e.drain !== 1 && `plans drain ${e.drain > 1 ? `${Math.round((e.drain - 1) * 100)}% more` : `${Math.round((1 - e.drain) * 100)}% less`}`,
    e.willing !== 0 && `${e.willing > 0 ? 'more' : 'less'} up for plans`,
  ].filter(Boolean);
  return <span className="text-neutral-400">{parts.length ? parts.join(' · ') : 'no effect'}</span>;
}

/** "Your body today": sleep, steps, heart, medication, cycle and screen time, each with what
 * it does to the battery (start of day), the drain rate, and willingness. Filled by phone or
 * watch apps (/api/wellbeing/import), typed in here, or demo data. */
export function LastNightCard({ signals, onSaved }: { signals: EnergySignals; onSaved: () => void }) {
  const w = signals.wellness;
  const body = signals.body ?? [];
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    sleep: w?.sleepHours?.toString() ?? '',
    steps: w?.steps?.toString() ?? '',
    hr: w?.restingHr ? String(Math.round(w.restingHr)) : '',
    screen: w?.phoneScreenMinutes ? String(Math.round((w.phoneScreenMinutes / 60) * 10) / 10) : '',
    bed: w?.phoneBeforeBedMinutes?.toString() ?? '',
    medsTaken: w?.medicationTaken?.toString() ?? '',
    medsPlanned: w?.medicationScheduled?.toString() ?? '',
    cycle: w?.cycleDay?.toString() ?? '',
  });
  const num = (v: string, mult = 1) => (v.trim() === '' ? undefined : Number(v) * mult);
  const drainToday = signals.dayAdjust?.drain?.[0] ?? 1;

  async function save() {
    await api.saveWellness({
      sleepHours: num(f.sleep),
      steps: num(f.steps),
      restingHr: num(f.hr),
      phoneScreenMinutes: num(f.screen, 60),
      phoneBeforeBedMinutes: num(f.bed),
      medicationTaken: num(f.medsTaken),
      medicationScheduled: num(f.medsPlanned),
      cycleDay: num(f.cycle),
    });
    setEditing(false);
    onSaved();
  }

  async function demo(s: 'rough' | 'normal' | 'great' | 'clear') {
    setBusy(true);
    await api.wellnessDemo(s);
    setBusy(false);
    onSaved();
  }

  const input =
    'mt-1 w-full rounded-lg bg-neutral-50 px-2 py-1.5 text-sm ring-1 ring-black/5 focus:outline-none focus:ring-neutral-400 dark:bg-neutral-800 dark:ring-white/10';
  const field = (key: keyof typeof f, label: string, step = '1') => (
    <label>
      {label}
      <input className={input} type="number" step={step} min="0" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
    </label>
  );

  return (
    <div className="mt-3 border-t border-black/5 pt-3 dark:border-white/10">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 text-xs text-neutral-500 dark:text-neutral-400">
        {body.length ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {body.map((e) => (
              <span key={e.key} className="flex items-center gap-1" title={e.note}>
                <Icon name={ICON[e.key]} size={15} className={tone(e)} />
                <span className="tabular-nums">{e.label.replace(/ (sleep|resting|screen time|before bed)$/, '').replace(' steps', '')}</span>
              </span>
            ))}
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <Icon name="favorite" size={16} className="text-neutral-400" />
            Add body data (sleep, steps, heart, cycle…)
          </span>
        )}
        <Icon name={open ? 'expand_less' : 'expand_more'} size={16} className="ml-auto flex-shrink-0 text-neutral-300 dark:text-neutral-600" />
      </button>

      {open && (
        <div className="mt-3 space-y-3 text-xs">
          {body.length > 0 && (
            <div className="space-y-1.5">
              {body.map((e) => (
                <div key={e.key} className="flex items-start gap-2">
                  <Icon name={ICON[e.key]} size={15} className={`mt-px ${tone(e)}`} />
                  <div className="min-w-0">
                    <div className="text-neutral-700 dark:text-neutral-200">{e.note.charAt(0).toUpperCase() + e.note.slice(1)}</div>
                    <Effect e={e} />
                  </div>
                </div>
              ))}
              {drainToday !== 1 && (
                <div className="rounded-lg bg-neutral-50 px-2 py-1.5 text-neutral-500 dark:bg-neutral-800/60 dark:text-neutral-400">
                  Today, plans cost {drainToday > 1 ? `${Math.round((drainToday - 1) * 100)}% more` : `${Math.round((1 - drainToday) * 100)}% less`} than usual.
                </div>
              )}
            </div>
          )}

          {editing ? (
            <div className="grid grid-cols-3 gap-2 text-[11px] text-neutral-400">
              {field('sleep', 'Sleep (h)', '0.5')}
              {field('steps', 'Steps', '500')}
              {field('hr', 'Resting HR')}
              {field('screen', 'Phone (h)', '0.5')}
              {field('bed', 'Before bed (m)', '5')}
              {field('cycle', 'Cycle day')}
              {field('medsTaken', 'Meds taken')}
              {field('medsPlanned', 'Meds planned')}
              <div className="col-span-3 flex justify-end gap-1">
                <button onClick={() => setEditing(false)} className="btn-ghost px-3 py-1 text-xs">Cancel</button>
                <button onClick={save} className="btn-primary px-3 py-1 text-xs">Save</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button onClick={() => setEditing(true)} className="btn-ghost px-2 py-1 text-xs">
                <Icon name="edit" size={14} /> Enter
              </button>
              <span className="ml-auto text-neutral-400">Demo:</span>
              {(['rough', 'normal', 'great'] as const).map((s) => (
                <button key={s} disabled={busy} onClick={() => demo(s)} className="btn-ghost px-2 py-1 text-xs capitalize">
                  {s}
                </button>
              ))}
              {w?.sources?.includes('demo') && (
                <button disabled={busy} onClick={() => demo('clear')} className="btn-ghost px-2 py-1 text-xs" title="Remove demo data">
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
