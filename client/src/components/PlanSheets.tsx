import { useEffect, useState } from 'react';
import { api, type AutoFixed, type DayExplanation, type FixPlan, type FixProposal } from '../api';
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

/** Tap a day: where it starts and ends, what plans take and free time gives back, one line on
 * whether it's fine, and the plans themselves. */
function DaySheet({ date, onClose }: { date: string; onClose: () => void }) {
  const [d, setD] = useState<DayExplanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.explainDay(date).then(setD).catch((e) => setError(String(e)));
  }, [date]);

  const rows = d
    ? [
        ...d.items.map((it) => ({ key: `e${it.id}`, start: it.start, end: it.end, title: it.title, cost: it.cost as number | null, lock: it.mandatory })),
        ...d.blocks.map((b, i) => ({ key: `b${i}`, start: b.start, end: b.end, title: 'Recharge time', cost: null, lock: false })),
      ].sort((a, b) => a.start.localeCompare(b.start))
    : [];

  return (
    <Sheet title={d ? `${d.label.charAt(0).toUpperCase()}${d.label.slice(1)}` : dayName(date)} onClose={onClose}>
      {error && <div className="text-sm text-red-600">{error}</div>}
      {!d && !error && <div className="text-sm text-neutral-500">Loading…</div>}
      {d && (
        <div className="space-y-4 text-sm">
          <div className="flex items-center gap-2 text-3xl font-semibold tabular-nums">
            <span className="text-neutral-400">{d.startBattery}%</span>
            <Icon name="arrow_forward" size={22} className="text-neutral-400" />
            <span className={color(d.endBattery)}>{d.endBattery}%</span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Plans', d.planEffect > 0 ? `+${d.planEffect}%` : `${d.planEffect === 0 ? '' : '−'}${Math.abs(d.planEffect)}%`],
              ['Free time', `+${d.restEffect}%`],
              ['Mandatory', `${d.mandatoryHours}h`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
                <div className="text-xs text-neutral-500">{k}</div>
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">{v}</div>
              </div>
            ))}
          </div>

          <div>
            <div className={d.overbooked ? 'font-medium text-red-600 dark:text-red-400' : 'font-medium text-neutral-800 dark:text-neutral-200'}>{d.verdict}</div>
            {d.note && <div className="mt-0.5 text-xs text-neutral-500">{d.note}</div>}
          </div>

          <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {rows.length === 0 && <div className="text-neutral-500">Nothing planned.</div>}
            {rows.map((r) => (
              <div key={r.key} className="flex items-center gap-3 py-2">
                <span className="w-16 shrink-0 text-xs tabular-nums text-neutral-500">{time(r.start)}</span>
                <span className={`min-w-0 flex-1 truncate ${r.cost === null ? 'text-green-600 dark:text-green-400' : 'text-neutral-900 dark:text-neutral-100'}`}>
                  {r.title}
                </span>
                {r.lock && <Icon name="lock" size={14} className="text-neutral-400" />}
                {r.cost !== null && (
                  <span className={`tabular-nums ${r.cost < 0 ? 'text-green-600 dark:text-green-400' : 'text-neutral-700 dark:text-neutral-300'}`}>
                    {r.cost < 0 ? `+${-r.cost}%` : `−${r.cost}%`}
                  </span>
                )}
              </div>
            ))}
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

/** "Ana", "Ana and Besart", "Ana, Besart and Petar". */
function names(xs: string[]): string {
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** Each change asks "Sure?" first, with the exact message the people on the plan will get.
 * Safe changes (your own plans, nobody else on them) are already made when this opens, if
 * "Fix overbooked days for me" is on: listed at the top with Undo. */
function FixWeekSheet({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<FixPlan | null>(null);
  const [auto, setAuto] = useState<(AutoFixed & { undone?: string })[]>([]);
  const [done, setDone] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  /** The change (or 'all') waiting for your yes. */
  const [confirming, setConfirming] = useState<number | 'all' | null>(null);

  const load = () => api.fixWeek().then(setPlan);
  useEffect(() => {
    api.fixWeekNow().then(({ done: made, ...rest }) => {
      setPlan(rest);
      setAuto(made);
      if (made.length) emitDataChanged();
    });
  }, []);

  async function apply(p: FixProposal) {
    setBusy(true);
    const r = await api.applyFix(p).catch(() => ({ ok: false, message: "Couldn't make that change." }));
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
    setConfirming(null);
    setDone((d) => ({ ...d, ...results }));
    emitDataChanged();
  }

  async function undo(a: AutoFixed) {
    const r = await api.undoFix({ eventId: a.eventId, start: a.start, end: a.end });
    setAuto((list) => list.map((x) => (x.eventId === a.eventId ? { ...x, undone: r.message } : x)));
    emitDataChanged();
  }

  const doable = plan?.proposals.filter((p) => p.canApply && !done[p.eventId]) ?? [];
  const label = (p: FixProposal) => `${ACTION_LABEL[p.action]}${p.people.length ? ` & tell ${names(p.people)}` : ' it'}…`;
  const question = (p: FixProposal) =>
    p.action === 'cancel' ? `Cancel ${p.title}? It gets parked, not lost.` : `${ACTION_LABEL[p.action]} ${p.title}?`;
  const everyone = [...new Set(doable.flatMap((p) => p.people))];

  return (
    <Sheet title="Fix my week" onClose={onClose}>
      {!plan && <div className="text-sm text-neutral-500">Simulating every option…</div>}
      {plan && (
        <div className="space-y-4 text-sm">
          {auto.length > 0 && (
            <div className="space-y-1.5 rounded-xl bg-emerald-50 p-3 dark:bg-emerald-900/20">
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Done for you (only your own plans)</div>
              {auto.map((a) => (
                <div key={a.eventId} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-neutral-700 dark:text-neutral-300">{a.undone ?? a.message}</span>
                  {!a.undone && (
                    <button onClick={() => undo(a)} className="btn-ghost shrink-0 px-2 py-0.5 text-xs ring-1 ring-black/10 dark:ring-white/10">
                      Undo
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="text-neutral-700 dark:text-neutral-300">
            {auto.length > 0 && plan.proposals.length === 0 ? 'That was all it needed.' : plan.message}
          </div>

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
                    <span className="text-neutral-800 dark:text-neutral-200">{p.summary.replace(/ \((Has other invitees|It has invitees)[^)]*\)/, '')}</span>
                  </div>
                </div>
                <div className="mt-2">
                  {done[p.eventId] ? (
                    <div className="flex items-start gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                      <Icon name="check" size={16} /> <span>{done[p.eventId]}</span>
                    </div>
                  ) : !p.canApply ? (
                    <div className="flex items-center gap-1 text-xs text-neutral-400">
                      <Icon name="group" size={14} /> It has invitees the app can't message: change it with them
                    </div>
                  ) : confirming === p.eventId ? (
                    <div className="space-y-2 rounded-lg bg-white p-2.5 text-xs ring-1 ring-black/10 dark:bg-neutral-900 dark:ring-white/10">
                      <div className="font-medium text-neutral-800 dark:text-neutral-200">{question(p)}</div>
                      {p.messages.map((m) => (
                        <div key={m.name} className="text-neutral-600 dark:text-neutral-300">
                          {m.name} gets on WhatsApp: <span className="italic">“{m.text}”</span>
                        </div>
                      ))}
                      <div className="flex gap-2">
                        <button disabled={busy} onClick={() => apply(p)} className="btn-primary px-3 py-1 text-xs">
                          {busy ? 'Doing it…' : `Yes, ${ACTION_LABEL[p.action].toLowerCase()} it${p.messages.length ? ' and send' : ''}`}
                        </button>
                        <button disabled={busy} onClick={() => setConfirming(null)} className="btn-ghost px-3 py-1 text-xs">
                          No
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => setConfirming(p.eventId)}
                      className={`px-3 py-1 text-xs ${p.action === 'cancel' ? 'btn-ghost text-red-600 ring-1 ring-red-200 dark:text-red-400 dark:ring-red-900' : 'btn-ghost ring-1 ring-black/10 dark:ring-white/10'}`}
                    >
                      {label(p)}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {confirming === 'all' && (
            <div className="space-y-2 rounded-xl bg-white p-3 text-xs ring-1 ring-black/10 dark:bg-neutral-900 dark:ring-white/10">
              <div className="font-medium text-neutral-800 dark:text-neutral-200">
                Make all {doable.length} changes?{doable.some((p) => p.action === 'cancel') ? ' Cancelled plans get parked, not lost.' : ''}
              </div>
              {everyone.length > 0 && (
                <div className="text-neutral-600 dark:text-neutral-300">{names(everyone)} will get a WhatsApp message (shown on each change above).</div>
              )}
              <div className="flex gap-2">
                <button disabled={busy} onClick={applyAll} className="btn-primary px-3 py-1 text-xs">
                  {busy ? 'Doing it…' : 'Yes, make them'}
                </button>
                <button disabled={busy} onClick={() => setConfirming(null)} className="btn-ghost px-3 py-1 text-xs">
                  No
                </button>
              </div>
            </div>
          )}

          <div className="flex gap-2">
            {doable.length > 1 && confirming !== 'all' && (
              <button disabled={busy} onClick={() => setConfirming('all')} className="btn-primary flex-1 py-2">
                Fix all {doable.length}…
              </button>
            )}
            {Object.keys(done).length > 0 && (
              <button onClick={() => load()} className="btn-ghost flex-1 py-2 ring-1 ring-black/10 dark:ring-white/10">
                Re-check the week
              </button>
            )}
          </div>
          <div className="text-[11px] text-neutral-500">
            Nothing here changes until you say yes. Must-dos are never touched. Cancelled plans are parked, not deleted. When a plan has
            people on it, they get the message shown before you confirm.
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
