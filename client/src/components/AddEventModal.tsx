import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { api, OverlapError, type Overlap, type Person } from '../api';

const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export const ACTIVITY_TYPES = [
  'dinner',
  'meeting',
  'party',
  'date',
  'family',
  'call',
  'uni',
  'chores',
  'gym',
  'errands',
  'commute',
  'cooking',
  'sleep',
  'work',
  // recharging by default (your ratings can change that)
  'walk',
  'nature',
  'reading',
  'meditation',
  'hobby',
  'music',
  'gaming',
  'nap',
  'alone',
  'other',
];

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface AddEventInitial {
  title?: string;
  activityType?: string;
  start?: Date;
  durationHours?: number;
  selectedIds?: number[];
  /** Names mentioned by voice that didn't match an existing person — shown as chips,
   * created as new people on submit unless removed first. */
  pendingNewNames?: string[];
}

export function AddEventModal({
  onClose,
  onCreated,
  initial,
}: {
  onClose: () => void;
  onCreated: () => void;
  initial?: AddEventInitial;
}) {
  const [people, setPeople] = useState<Person[]>([]);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [activityType, setActivityType] = useState(initial?.activityType ?? 'meeting');
  const [isWork, setIsWork] = useState(false);
  const [start, setStart] = useState(toLocalInputValue(initial?.start ?? new Date()));
  const [durationHours, setDurationHours] = useState(initial?.durationHours ?? 1);
  const [selectedIds, setSelectedIds] = useState<number[]>(initial?.selectedIds ?? []);
  const [pendingNames, setPendingNames] = useState<string[]>(initial?.pendingNewNames ?? []);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleWarning, setGoogleWarning] = useState<string | null>(null);
  /** The time is taken: what's there, and the nearest free time. */
  const [overlap, setOverlap] = useState<Overlap | null>(null);
  useEffect(() => setOverlap(null), [start, durationHours]);

  useEffect(() => {
    api.people().then(setPeople);
  }, []);

  function toggleAttendee(id: number) {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function addNewPerson() {
    if (!newName.trim()) return;
    const { id } = await api.createPerson({ display_name: newName.trim() });
    setPeople((p) => [
      ...p,
      { id, display_name: newName.trim(), relationship: 'private', confirmed_label: null, vibe: null, score: null },
    ]);
    setSelectedIds((ids) => [...ids, id]);
    setNewName('');
  }

  async function handleSubmit(opts: { at?: string; allowOverlap?: boolean } = {}) {
    if (!title.trim()) {
      setError('Give it a title.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const newIds = await Promise.all(pendingNames.map((name) => api.createPerson({ display_name: name })));
      const allIds = [...selectedIds, ...newIds.map((n) => n.id)];
      // Created once: a retry after "that time is taken" mustn't add them twice.
      if (newIds.length) {
        setSelectedIds(allIds);
        setPendingNames([]);
      }
      const startDate = new Date(opts.at ?? start);
      const endDate = new Date(startDate.getTime() + durationHours * 3_600_000);
      const created = await api.createEvent({
        title: title.trim(),
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        activity_type: activityType,
        is_work: isWork,
        group_size: allIds.length + 1,
        person_ids: allIds,
        allow_overlap: opts.allowOverlap,
      });
      onCreated();

      // Saved locally either way — only the Google push can fail, so don't block on it,
      // just make the failure visible instead of pretending it worked.
      if (created.googleSync && !created.googleSync.pushed && created.googleSync.error) {
        setGoogleWarning(created.googleSync.error);
        setSubmitting(false);
      } else {
        onClose();
      }
    } catch (err) {
      if (err instanceof OverlapError) setOverlap(err.overlap);
      else setError('Could not save that event.');
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10">
        <div className="mb-4 text-lg font-medium text-neutral-900 dark:text-neutral-100">
          {initial ? 'Confirm what we heard' : 'Add an unplanned event'}
        </div>

        <label className="mb-3 block text-sm">
          <div className="mb-1 text-neutral-500 dark:text-neutral-400">Title</div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Coffee with..."
            className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100"
          />
        </label>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <label className="text-sm">
            <div className="mb-1 text-neutral-500 dark:text-neutral-400">Starts</div>
            <input
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100"
            />
          </label>
          <label className="text-sm">
            <div className="mb-1 text-neutral-500 dark:text-neutral-400">Duration (hours)</div>
            <input
              type="number"
              min={0.25}
              step={0.25}
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100"
            />
          </label>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <label className="text-sm">
            <div className="mb-1 text-neutral-500 dark:text-neutral-400">Type</div>
            <select
              value={activityType}
              onChange={(e) => setActivityType(e.target.value)}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100 capitalize"
            >
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-6 flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
            <input type="checkbox" checked={isWork} onChange={(e) => setIsWork(e.target.checked)} />
            Work event
          </label>
        </div>

        <div className="mb-3">
          <div className="mb-1 text-sm text-neutral-500 dark:text-neutral-400">Who's there</div>
          {pendingNames.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {pendingNames.map((name) => (
                <button
                  key={name}
                  onClick={() => setPendingNames((names) => names.filter((n) => n !== name))}
                  className="rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-300"
                  title="Not in your list yet — will be added as a new person. Click to remove."
                >
                  <span className="inline-flex items-center gap-1">{name} (new) <Icon name="close" size={14} /></span>
                </button>
              ))}
            </div>
          )}
          <div className="mb-2 flex flex-wrap gap-1.5">
            {people.map((p) => (
              <button
                key={p.id}
                onClick={() => toggleAttendee(p.id)}
                className={`rounded-full border px-2.5 py-1 text-xs ${
                  selectedIds.includes(p.id) ? 'border-indigo-400 dark:border-indigo-500 bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300' : 'border-neutral-300 dark:border-neutral-600 text-neutral-600 dark:text-neutral-400'
                }`}
              >
                {p.display_name}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Add someone new..."
              className="flex-1 rounded-md border border-neutral-300 dark:border-neutral-600 p-1.5 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100"
            />
            <button onClick={addNewPerson} className="rounded-md border border-neutral-300 dark:border-neutral-600 px-3 text-sm text-neutral-700 dark:text-neutral-300">
              Add
            </button>
          </div>
        </div>

        {error && <div className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</div>}
        {overlap && (
          <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
            <div>
              That overlaps with <b>{overlap.clash.title}</b> ({hm(overlap.clash.start)}–{hm(overlap.clash.end)}).
              {overlap.suggestion ? ` ${hm(overlap.suggestion.start)} is free.` : ' The day has no free time around it.'}
            </div>
            <div className="mt-2 flex gap-2">
              {overlap.suggestion && (
                <button
                  disabled={submitting}
                  onClick={() => {
                    const at = overlap.suggestion!.start;
                    setStart(toLocalInputValue(new Date(at)));
                    handleSubmit({ at });
                  }}
                  className="rounded-md bg-neutral-900 px-3 py-1 font-medium text-white dark:bg-white dark:text-neutral-900"
                >
                  Move to {hm(overlap.suggestion.start)}
                </button>
              )}
              <button
                disabled={submitting}
                onClick={() => handleSubmit({ allowOverlap: true })}
                className="rounded-md border border-amber-300 px-3 py-1 dark:border-amber-700"
              >
                Add anyway
              </button>
            </div>
          </div>
        )}
        {googleWarning && (
          <div className="mb-3 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-2 text-xs text-amber-700 dark:text-amber-300">
            Saved here, but couldn't add it to Google Calendar: {googleWarning}
          </div>
        )}

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-md border border-neutral-300 dark:border-neutral-600 py-2 text-sm text-neutral-700 dark:text-neutral-300">
            {googleWarning ? 'Close' : 'Cancel'}
          </button>
          <button
            onClick={() => handleSubmit()}
            disabled={submitting || Boolean(googleWarning)}
            className="flex-1 rounded-md bg-neutral-900 dark:bg-white dark:text-neutral-900 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:hover:bg-neutral-200 disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save event'}
          </button>
        </div>
      </div>
    </div>
  );
}
