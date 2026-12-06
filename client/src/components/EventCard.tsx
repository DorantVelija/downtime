import { useState } from 'react';
import type { EventWithPrediction } from '../api';
import { Icon } from './Icon';

function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'short' });
}
function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** One row per event; tap to see why it costs what it does and the actions. */
export function EventCard({
  event,
  onLog,
  onVoiceCheckin,
  onDelete,
}: {
  event: EventWithPrediction;
  onLog: () => void;
  onVoiceCheckin?: () => void;
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { prediction } = event;
  const cost = Math.round(prediction.predictedCost);
  const needsLog = new Date(event.end) < new Date() && !event.rated;

  return (
    <div className="card p-0">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <div className="w-16 flex-shrink-0 text-center">
          <div className="text-[11px] uppercase text-neutral-400">{dayLabel(event.start)}</div>
          <div className="whitespace-nowrap text-xs font-medium tabular-nums">{timeLabel(event.start)}</div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{event.title}</span>
            {!!event.mandatory && <Icon name="lock" size={14} className="text-neutral-400" />}
          </div>
          {event.attendees.length > 0 && (
            <div className="truncate text-xs text-neutral-400">{event.attendees.map((a) => a.display_name).join(', ')}</div>
          )}
        </div>
        {needsLog ? (
          <span className="rounded-full bg-neutral-900 px-2 py-0.5 text-[11px] font-medium text-white dark:bg-white dark:text-neutral-900">Log</span>
        ) : (
          <span
            className={`flex-shrink-0 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${
              cost < 0
                ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                : cost >= 40
                  ? 'bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400'
                  : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            {cost < 0 ? `+${-cost}%` : `−${cost}%`}
          </span>
        )}
      </button>

      {open && (
        <div className="border-t border-black/5 px-4 py-3 text-xs text-neutral-500 dark:border-white/10 dark:text-neutral-400">
          <div>{prediction.explanation}</div>
          <div className="mt-1 text-neutral-400">
            {event.mandatory ? 'Mandatory' : 'Optional'} · {Math.round(prediction.pDrained * 100)}% chance drained
            {prediction.confidence < 0.4 && ' · low confidence'}
            {event.rated && ' · rated'}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {needsLog && (
              <button onClick={onLog} className="btn-primary px-3 py-1 text-xs">
                <Icon name="edit_note" size={16} /> Log it
              </button>
            )}
            {needsLog && onVoiceCheckin && (
              <button onClick={onVoiceCheckin} className="btn-ghost px-3 py-1 text-xs ring-1 ring-black/10 dark:ring-white/10">
                <Icon name="mic" size={16} /> By voice
              </button>
            )}
            {onDelete && (
              <button onClick={onDelete} className="btn-ghost ml-auto px-3 py-1 text-xs text-red-600 dark:text-red-400">
                {new Date(event.end) > new Date() ? (
                  <>
                    <Icon name="event_busy" size={16} /> Cancel plan
                  </>
                ) : (
                  <>
                    <Icon name="delete" size={16} /> Delete
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
