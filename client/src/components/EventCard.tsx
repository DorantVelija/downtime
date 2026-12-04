import type { EventWithPrediction } from '../api';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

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
  const { prediction } = event;
  const hasEnded = new Date(event.end) < new Date();
  const lowConfidence = prediction.confidence < 0.4;

  return (
    <div className="group relative rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 shadow-sm">
      {onDelete && (
        <button
          onClick={onDelete}
          title="Delete event"
          className="absolute right-2 top-2 rounded p-1 text-gray-300 dark:text-gray-600 opacity-0 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500 dark:text-red-400 group-hover:opacity-100"
        >
          ✕
        </button>
      )}
      <div className={`flex items-start justify-between gap-3 ${onDelete ? 'pr-4' : ''}`}>
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-gray-900 dark:text-gray-100">{event.title}</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                event.mandatory ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
              }`}
            >
              {event.mandatory ? 'Mandatory' : 'Optional'}
            </span>
          </div>
          <div className="text-sm text-gray-500 dark:text-gray-400">{formatTime(event.start)}</div>
          {event.attendees.length > 0 && (
            <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              with {event.attendees.map((a) => a.display_name).join(', ')}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className={`text-sm font-semibold ${prediction.predictedCost < 0 ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}`}>
            {prediction.predictedCost < 0
              ? `+${Math.abs(prediction.predictedCost).toFixed(0)}% recharge`
              : `${prediction.predictedCost.toFixed(0)}% cost`}
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {Math.round(prediction.pDrained * 100)}% chance drained
            {lowConfidence && <span className="ml-1 italic">(low confidence)</span>}
          </div>
        </div>
      </div>
      <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">{prediction.explanation}</div>

      {hasEnded && !event.rated && (
        <div className="mt-3 flex gap-2">
          <button
            onClick={onLog}
            className="rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium hover:bg-violet-500"
          >
            Log it
          </button>
          {onVoiceCheckin && (
            <button
              onClick={onVoiceCheckin}
              className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-1.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              Check in by voice
            </button>
          )}
        </div>
      )}
      {event.rated && <div className="mt-3 text-xs text-green-600 dark:text-green-400">Rated</div>}
    </div>
  );
}
