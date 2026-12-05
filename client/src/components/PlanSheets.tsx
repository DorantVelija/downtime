import { useEffect, useState } from 'react';
import { api, type DayExplanation, type FixPlan, type FixProposal } from '../api';
import { OPEN_DAY, OPEN_FIX_WEEK, OPEN_PERSON, emitDataChanged, emitOpenFixWeek } from '../appEvents';
import { PersonSheet } from './PersonSheet';
import { Icon } from './Icon';

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayName = (date: string) => WEEKDAY[new Date(`${date}T12:00:00`).getDay()];
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const color = (v: number) => (v >= 60 ? 'text-green-600 dark:text-green-400' : v >= 35 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400');

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="text-lg font-semibold tracking-tight">{title}</div>
          <button onClick={onClose} className="icon-btn h-8 w-8" aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function DaySheet({ date, onClose }: { date: string; onClose: () => void }) {
  const [d, setD] = useState<DayExplanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.explainDay(date).then(setD).catch((e) => setError(String(e)));
  }, [date]);

  return (
    <Sheet title={d ? `${d.label.charAt(0).toUpperCase()}${d.label.slice(1)}: ${d.startBattery}% → ${d.endBattery}%` : dayName(date)} onClose={onClose}>
      {error && <div className="text-sm text-red-600">{error}</div>}
      {!d && !error && <div className="text-sm text-neutral-500">Loading…</div>}
      {d && (
        <div className="space-y-4 text-sm">
          <ul className="space-y-1 text-neutral-700 dark:text-neutral-300">
            {d.why.map((w, i) => (
              <li key={i}>• {w}</li>
            ))}
          </ul>

          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-neutral-500">What's planned</div>
            {d.items.length === 0 && <div className="text-neutral-500">Nothing on the calendar.</div>}
            <div className="space-y-2">
              {d.items.map((it) => (
                <div key={it.id} className="rounded-xl bg-neutral-50 p-2.5 dark:bg-neutral-800/60">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">
                      {it.title}
                      <span className="ml-2 text-xs font-normal text-neutral-500">
                        {time(it.start)}–{time(it.end)}
                      </span>
                    </span>
                    <span className={it.cost < 0 ? 'text-green-600 dark:text-green-400' : 'text-neutral-900 dark:text-neutral-100'}>
                      {it.cost < 0 ? `+${-it.cost}%` : `−${it.cost}%`}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                    {it.mandatory ? 'Mandatory · ' : it.routine ? 'Routine · ' : 'Optional · '}
                    {it.explanation}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
              <div className="text-neutral-500">Free time</div>
              <div className="font-medium text-neutral-900 dark:text-neutral-100">
                {d.freeHours}h (+{d.recoveryFromFreeTime}%)
              </div>
            </div>
            <div className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
              <div className="text-neutral-500">Mandatory</div>
              <div className="font-medium text-neutral-900 dark:text-neutral-100">{d.mandatoryHours}h</div>
            </div>
            <div className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
              <div className="text-neutral-500">Willingness</div>
              <div className="font-medium text-neutral-900 dark:text-neutral-100">{d.willingness.label}</div>
            </div>
          </div>

          {d.overbooked && d.items.some((x) => x.canChange) && (
            <button
              onClick={() => {
                onClose();
                emitOpenFixWeek();
              }}
              className="btn-primary w-full py-2"
            >
              <Icon name="auto_fix_high" size={18} /> Fix my week
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}

const ACTION_LABEL: Record<FixProposal['action'], string> = { shorten: 'Shorten', move: 'Move', cancel: 'Cancel' };

function FixWeekSheet({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<FixPlan | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [done, setDone] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const load = () => api.fixWeek().then(setPlan);
  useEffect(() => {
    load();
  }, []);

  async function apply(p: FixProposal) {
    setBusy(true);
    const r = await api.applyFix(p);
    setBusy(false);
    setConfirming(null);
    setDone((d) => ({ ...d, [p.eventId]: r.message }));
    emitDataChanged();
  }

  async function applyAll() {
    if (!plan) return;
    setBusy(true);
    const results: Record<number, string> = {};
    for (const p of plan.proposals.filter((x) => x.canApply && !done[x.eventId])) results[p.eventId] = (await api.applyFix(p)).message;
    setBusy(false);
    setDone((d) => ({ ...d, ...results }));
    emitDataChanged();
  }

  const doable = plan?.proposals.filter((p) => p.canApply && !done[p.eventId]) ?? [];

  return (
    <Sheet title="Fix my week" onClose={onClose}>
      {!plan && <div className="text-sm text-neutral-500">Simulating every option…</div>}
      {plan && (
        <div className="space-y-4 text-sm">
          <div className="text-neutral-700 dark:text-neutral-300">{plan.message}</div>

          {plan.proposals.length > 0 && (
            <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
              {plan.before.map((d, i) => (
                <div key={d.date} className="rounded-lg bg-neutral-50 p-1 dark:bg-neutral-800/60">
                  <div className="text-neutral-500">{dayName(d.date).slice(0, 3)}</div>
                  <div className={color(d.endOfDayBattery)}>{d.endOfDayBattery}%</div>
                  <div className="text-neutral-400">↓</div>
                  <div className={`font-medium ${color(plan.after[i].endOfDayBattery)}`}>{plan.after[i].endOfDayBattery}%</div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            {plan.proposals.map((p) => (
              <div key={`${p.eventId}-${p.action}`} className="rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800/60">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span
                      className={`mr-2 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                        p.action === 'cancel'
                          ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                          : p.action === 'move'
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      }`}
                    >
                      {ACTION_LABEL[p.action]}
                    </span>
                    <span className="text-neutral-800 dark:text-neutral-200">{p.summary.replace(/ \(Has other invitees[^)]*\)/, '')}</span>
                  </div>
                </div>
                <div className="mt-2">
                  {done[p.eventId] ? (
                    <div className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400"><Icon name="check" size={16} /> {done[p.eventId]}</div>
                  ) : !p.canApply ? (
                    <div className="flex items-center gap-1 text-xs text-neutral-400"><Icon name="group" size={14} /> Change it with the others</div>
                  ) : confirming === p.eventId ? (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-neutral-600 dark:text-neutral-300">
                        Cancel it? (It gets parked, not lost.)
                      </span>
                      <button disabled={busy} onClick={() => apply(p)} className="btn-primary px-3 py-1 text-xs">
                        Yes
                      </button>
                      <button onClick={() => setConfirming(null)} className="btn-ghost px-3 py-1 text-xs">
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => (p.action === 'cancel' ? setConfirming(p.eventId) : apply(p))}
                      className="btn-ghost px-3 py-1 text-xs ring-1 ring-black/10 dark:ring-white/10"
                    >
                      {ACTION_LABEL[p.action]} it{p.action === 'cancel' ? '…' : ''}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            {doable.length > 1 && (
              <button disabled={busy} onClick={applyAll} className="btn-primary flex-1 py-2">
                Apply all {doable.length} I can do
              </button>
            )}
            {Object.keys(done).length > 0 && (
              <button onClick={() => load()} className="btn-ghost flex-1 py-2 ring-1 ring-black/10 dark:ring-white/10">
                Re-check the week
              </button>
            )}
          </div>
          <div className="text-[11px] text-neutral-500">
            Mandatory plans are never touched. Cancelled plans are parked, not deleted.
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** Mounted once in App. Opens on emitOpenFixWeek() / emitOpenDay(date) from anywhere. */
export function PlanSheets() {
  const [fixOpen, setFixOpen] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [person, setPerson] = useState<number | null>(null);
  useEffect(() => {
    const openFix = () => setFixOpen(true);
    const openDay = (e: Event) => setDay((e as CustomEvent<string>).detail);
    const openPerson = (e: Event) => setPerson((e as CustomEvent<number>).detail);
    window.addEventListener(OPEN_FIX_WEEK, openFix);
    window.addEventListener(OPEN_DAY, openDay);
    window.addEventListener(OPEN_PERSON, openPerson);
    return () => {
      window.removeEventListener(OPEN_FIX_WEEK, openFix);
      window.removeEventListener(OPEN_DAY, openDay);
      window.removeEventListener(OPEN_PERSON, openPerson);
    };
  }, []);
  return (
    <>
      {fixOpen && <FixWeekSheet onClose={() => setFixOpen(false)} />}
      {day && <DaySheet date={day} onClose={() => setDay(null)} />}
      {person !== null && <PersonSheet personId={person} onClose={() => setPerson(null)} />}
    </>
  );
}
