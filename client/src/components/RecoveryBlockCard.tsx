import type { RecoveryBlock } from '../api';
import { Icon } from './Icon';

function minutesOf(block: RecoveryBlock): number {
  return Math.round((new Date(block.end).getTime() - new Date(block.start).getTime()) / 60_000);
}
function durationLabel(min: number): string {
  return min < 60 ? `${min}m` : `${Math.round((min / 60) * 10) / 10}h`;
}

/** A recharge block on the timeline: length, −/+ 30 min, remove. */
export function RecoveryBlockCard({
  block,
  onRemove,
  onResize,
}: {
  block: RecoveryBlock;
  onRemove: () => void;
  onResize?: (deltaMinutes: number) => void;
}) {
  const minutes = minutesOf(block);
  const start = new Date(block.start);
  return (
    <div
      className="flex items-center gap-3 rounded-2xl bg-emerald-50/70 px-4 py-2.5 ring-1 ring-emerald-600/10 dark:bg-emerald-950/30 dark:ring-emerald-400/15"
      title={block.reason ?? undefined}
    >
      <div className="w-16 flex-shrink-0 text-center">
        <div className="text-[11px] uppercase text-emerald-700/60 dark:text-emerald-400/60">{start.toLocaleDateString(undefined, { weekday: 'short' })}</div>
        <div className="whitespace-nowrap text-xs font-medium tabular-nums text-emerald-800 dark:text-emerald-300">
          {start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-emerald-800 dark:text-emerald-300">
        <Icon name="spa" size={18} />
        <span className="truncate">{block.kind === 'protect_day' ? 'Quiet evening' : 'Recharge'}</span>
        <span className="text-xs text-emerald-700/60 dark:text-emerald-400/60">{durationLabel(minutes)}</span>
        {block.google_event_id && <Icon name="event_available" size={14} className="text-emerald-700/50 dark:text-emerald-400/50" />}
      </div>
      <div className="flex items-center text-emerald-700 dark:text-emerald-400">
        {onResize && (
          <>
            <button onClick={() => onResize(-30)} disabled={minutes <= 30} className="icon-btn h-7 w-7 text-inherit disabled:opacity-30" aria-label="30 minutes shorter">
              <Icon name="remove" size={16} />
            </button>
            <button onClick={() => onResize(30)} className="icon-btn h-7 w-7 text-inherit" aria-label="30 minutes longer">
              <Icon name="add" size={16} />
            </button>
          </>
        )}
        <button onClick={onRemove} className="icon-btn h-7 w-7 text-inherit" aria-label="Remove">
          <Icon name="close" size={16} />
        </button>
      </div>
    </div>
  );
}
