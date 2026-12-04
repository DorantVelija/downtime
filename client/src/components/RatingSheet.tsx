import { useState } from 'react';
import type { EventWithPrediction } from '../api';

const TAG_OPTIONS = [
  'Loud venue',
  'Small talk',
  'Deep talk',
  'Ran late',
  'Had to perform',
  'Felt heard',
  'Obligation',
  'Alcohol',
];

export interface RatingDraft {
  stars: number;
  batteryDelta: number;
  tags: string[];
  description: string;
}

export function RatingSheet({
  event,
  initial,
  onClose,
  onSubmit,
}: {
  event: EventWithPrediction;
  initial?: Partial<RatingDraft>;
  onClose: () => void;
  onSubmit: (draft: RatingDraft & { drainPersonIds: number[]; highlightPersonIds: number[] }) => Promise<void>;
}) {
  const [stars, setStars] = useState(initial?.stars ?? 3);
  const [batteryDelta, setBatteryDelta] = useState(initial?.batteryDelta ?? -15);
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [drainIds, setDrainIds] = useState<number[]>([]);
  const [highlightIds, setHighlightIds] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);

  function toggleTag(tag: string) {
    setTags((t) => (t.includes(tag) ? t.filter((x) => x !== tag) : [...t, tag]));
  }

  function toggleFlag(personId: number, kind: 'drain' | 'highlight') {
    const [list, setList, otherSetList] =
      kind === 'drain' ? [drainIds, setDrainIds, setHighlightIds] : [highlightIds, setHighlightIds, setDrainIds];
    if (list.includes(personId)) {
      setList(list.filter((id) => id !== personId));
    } else {
      setList([...list, personId]);
      otherSetList((ids) => ids.filter((id) => id !== personId));
    }
  }

  async function handleSubmit() {
    setSubmitting(true);
    try {
      await onSubmit({ stars, batteryDelta, tags, description, drainPersonIds: drainIds, highlightPersonIds: highlightIds });
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-xl">
        <div className="mb-1 text-lg font-medium text-gray-900 dark:text-gray-100">{event.title}</div>
        <div className="mb-4 text-sm text-gray-500 dark:text-gray-400">How was it?</div>

        <div className="mb-4 flex justify-center gap-1 text-3xl">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} onClick={() => setStars(n)} className={n <= stars ? 'text-yellow-400' : 'text-gray-600 dark:text-gray-400'}>
              ★
            </button>
          ))}
        </div>

        <div className="mb-4">
          <div className="mb-1 flex justify-between text-sm text-gray-500 dark:text-gray-400">
            <span>Drained you</span>
            <span>Recharged you</span>
          </div>
          <input
            type="range"
            min={-50}
            max={30}
            value={batteryDelta}
            onChange={(e) => setBatteryDelta(Number(e.target.value))}
            className="w-full"
          />
          <div className="text-center text-sm font-medium text-gray-900 dark:text-gray-100">
            {batteryDelta > 0 ? `+${batteryDelta}%` : `${batteryDelta}%`}
          </div>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {TAG_OPTIONS.map((tag) => (
            <button
              key={tag}
              onClick={() => toggleTag(tag)}
              className={`rounded-full border px-2.5 py-1 text-xs ${
                tags.includes(tag) ? 'border-violet-400 dark:border-violet-500 bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' : 'border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>

        {event.attendees.length > 0 && (
          <div className="mb-4 space-y-1.5">
            {event.attendees.map((p) => (
              <div key={p.id} className="flex items-center justify-between text-sm text-gray-900 dark:text-gray-100">
                <span>{p.display_name}</span>
                <div className="flex gap-1">
                  <button
                    onClick={() => toggleFlag(p.id, 'drain')}
                    className={`rounded px-2 py-0.5 text-xs ${
                      drainIds.includes(p.id) ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                    }`}
                  >
                    Drain
                  </button>
                  <button
                    onClick={() => toggleFlag(p.id, 'highlight')}
                    className={`rounded px-2 py-0.5 text-xs ${
                      highlightIds.includes(p.id) ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                    }`}
                  >
                    Highlight
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="One line about it..."
          className="mb-4 w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 p-2 text-sm text-gray-900 dark:text-gray-100"
          rows={2}
        />

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-md border border-gray-300 dark:border-gray-600 py-2 text-sm text-gray-700 dark:text-gray-300">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="flex-1 rounded-md bg-violet-600 py-2 text-sm font-medium hover:bg-violet-500 disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
