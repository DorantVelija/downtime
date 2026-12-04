import type { RecoveryBlock } from '../api';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

export function RecoveryBlockCard({ block, onRemove }: { block: RecoveryBlock; onRemove: () => void }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-900/30 p-4">
      <div>
        <div className="font-medium text-teal-800 dark:text-teal-300">🔋 Recharge block</div>
        <div className="text-sm text-teal-600 dark:text-teal-400">
          {formatTime(block.start)} &ndash; {new Date(block.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
        </div>
        <div className="mt-1 text-xs text-teal-600 dark:text-teal-400">after {block.after_title}</div>
      </div>
      <button onClick={onRemove} className="rounded-md border border-teal-300 dark:border-teal-700 px-2.5 py-1 text-xs text-teal-700 dark:text-teal-300">
        Remove
      </button>
    </div>
  );
}
