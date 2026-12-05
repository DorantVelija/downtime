import { useState } from 'react';
import { api } from '../api';
import { ACTIVITY_TYPES } from './AddEventModal';

const DAYS: { value: string; label: string }[] = [
  { value: 'mon', label: 'Mon' },
  { value: 'tue', label: 'Tue' },
  { value: 'wed', label: 'Wed' },
  { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' },
  { value: 'sat', label: 'Sat' },
  { value: 'sun', label: 'Sun' },
];

export function AddRoutineModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [activityType, setActivityType] = useState('work');
  const [days, setDays] = useState<string[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [startTime, setStartTime] = useState('09:00');
  const [durationHours, setDurationHours] = useState(1);
  const [mandatory, setMandatory] = useState(true);
  const [isWork, setIsWork] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleDay(day: string) {
    setDays((d) => (d.includes(day) ? d.filter((x) => x !== day) : [...d, day]));
  }

  async function handleSubmit() {
    if (!title.trim() || days.length === 0) {
      setError('Give it a title and at least one day.');
      return;
    }
    setSubmitting(true);
    try {
      await api.createRoutine({
        title: title.trim(),
        activity_type: activityType,
        days_of_week: days,
        start_time: startTime,
        duration_hours: durationHours,
        mandatory,
        is_work: isWork,
      });
      onCreated();
      onClose();
    } catch {
      setError('Could not save that routine.');
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10">
        <div className="mb-4 text-lg font-medium text-neutral-900 dark:text-neutral-100">Add a recurring routine</div>

        <label className="mb-3 block text-sm">
          <div className="mb-1 text-neutral-500 dark:text-neutral-400">Title</div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Work, Gym, Sleep..."
            className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100"
          />
        </label>

        <div className="mb-3">
          <div className="mb-1 text-sm text-neutral-500 dark:text-neutral-400">Days</div>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((d) => (
              <button
                key={d.value}
                onClick={() => toggleDay(d.value)}
                className={`rounded-full border px-2.5 py-1 text-xs ${
                  days.includes(d.value) ? 'border-indigo-400 dark:border-indigo-500 bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300' : 'border-neutral-300 dark:border-neutral-600 text-neutral-600 dark:text-neutral-400'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <label className="text-sm">
            <div className="mb-1 text-neutral-500 dark:text-neutral-400">Start time</div>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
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
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm capitalize text-neutral-900 dark:text-neutral-100"
            >
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <div className="mt-6 flex flex-col gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isWork} onChange={(e) => setIsWork(e.target.checked)} />
              Work
            </label>
          </div>
        </div>

        <div className="mb-4 flex gap-2">
          <button
            onClick={() => setMandatory(true)}
            className={`flex-1 rounded-md border px-3 py-2 text-sm ${
              mandatory ? 'border-amber-400 dark:border-amber-500 bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300' : 'border-neutral-300 dark:border-neutral-600 text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Mandatory
          </button>
          <button
            onClick={() => setMandatory(false)}
            className={`flex-1 rounded-md border px-3 py-2 text-sm ${
              !mandatory ? 'border-green-400 dark:border-green-500 bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'border-neutral-300 dark:border-neutral-600 text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Flexible
          </button>
        </div>

        {error && <div className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</div>}

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-md border border-neutral-300 dark:border-neutral-600 py-2 text-sm text-neutral-700 dark:text-neutral-300">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="flex-1 rounded-md bg-neutral-900 dark:bg-white dark:text-neutral-900 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:hover:bg-neutral-200 disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save routine'}
          </button>
        </div>
      </div>
    </div>
  );
}
