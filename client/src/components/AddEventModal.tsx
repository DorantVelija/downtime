import { useEffect, useState } from 'react';
import { api, type Person } from '../api';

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

  async function handleSubmit() {
    if (!title.trim()) {
      setError('Give it a title.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const newIds = await Promise.all(pendingNames.map((name) => api.createPerson({ display_name: name })));
      const allIds = [...selectedIds, ...newIds.map((n) => n.id)];

      const startDate = new Date(start);
      const endDate = new Date(startDate.getTime() + durationHours * 3_600_000);
      const created = await api.createEvent({
        title: title.trim(),
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        activity_type: activityType,
        is_work: isWork,
        group_size: allIds.length + 1,
        person_ids: allIds,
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
    } catch {
      setError('Could not save that event.');
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-xl">
        <div className="mb-4 text-lg font-medium text-gray-900 dark:text-gray-100">
          {initial ? 'Confirm what we heard' : 'Add an unplanned event'}
        </div>

        <label className="mb-3 block text-sm">
          <div className="mb-1 text-gray-500 dark:text-gray-400">Title</div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Coffee with..."
            className="w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100"
          />
        </label>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <label className="text-sm">
            <div className="mb-1 text-gray-500 dark:text-gray-400">Starts</div>
            <input
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100"
            />
          </label>
          <label className="text-sm">
            <div className="mb-1 text-gray-500 dark:text-gray-400">Duration (hours)</div>
            <input
              type="number"
              min={0.25}
              step={0.25}
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
              className="w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100"
            />
          </label>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <label className="text-sm">
            <div className="mb-1 text-gray-500 dark:text-gray-400">Type</div>
            <select
              value={activityType}
              onChange={(e) => setActivityType(e.target.value)}
              className="w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 capitalize"
            >
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-6 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" checked={isWork} onChange={(e) => setIsWork(e.target.checked)} />
            Work event
          </label>
        </div>

        <div className="mb-3">
          <div className="mb-1 text-sm text-gray-500 dark:text-gray-400">Who's there</div>
          {pendingNames.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {pendingNames.map((name) => (
                <button
                  key={name}
                  onClick={() => setPendingNames((names) => names.filter((n) => n !== name))}
                  className="rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-300"
                  title="Not in your list yet — will be added as a new person. Click to remove."
                >
                  {name} (new) ✕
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
                  selectedIds.includes(p.id) ? 'border-violet-400 dark:border-violet-500 bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400'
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
              className="flex-1 rounded-md border border-gray-300 dark:border-gray-600 p-1.5 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100"
            />
            <button onClick={addNewPerson} className="rounded-md border border-gray-300 dark:border-gray-600 px-3 text-sm text-gray-700 dark:text-gray-300">
              Add
            </button>
          </div>
        </div>

        {error && <div className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</div>}
        {googleWarning && (
          <div className="mb-3 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-2 text-xs text-amber-700 dark:text-amber-300">
            Saved here, but couldn't add it to Google Calendar: {googleWarning}
          </div>
        )}

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-md border border-gray-300 dark:border-gray-600 py-2 text-sm text-gray-700 dark:text-gray-300">
            {googleWarning ? 'Close' : 'Cancel'}
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting || Boolean(googleWarning)}
            className="flex-1 rounded-md bg-violet-600 py-2 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save event'}
          </button>
        </div>
      </div>
    </div>
  );
}
