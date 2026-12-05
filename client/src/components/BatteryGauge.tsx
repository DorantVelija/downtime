export function levelColor(level: number): string {
  if (level >= 60) return '#22c55e';
  if (level >= 35) return '#f59e0b';
  return '#ef4444';
}

export function levelLabel(level: number): string {
  return level >= 60 ? 'Charged' : level >= 35 ? 'Running low' : 'Depleted';
}

/** Battery as a ring with the percentage in the middle. */
export function BatteryGauge({ level, size = 112 }: { level: number; size?: number }) {
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, level));
  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-neutral-100 dark:stroke-neutral-800" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={levelColor(pct)}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          style={{ transition: 'stroke-dashoffset 600ms ease, stroke 600ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-semibold tabular-nums tracking-tight">
          {pct}
          <span className="ml-0.5 text-base font-normal text-neutral-400">%</span>
        </span>
      </div>
    </div>
  );
}
