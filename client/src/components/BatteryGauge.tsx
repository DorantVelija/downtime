function colorFor(level: number): string {
  if (level >= 60) return '#4ade80';
  if (level >= 35) return '#facc15';
  return '#f87171';
}

export function BatteryGauge({ level }: { level: number }) {
  const color = colorFor(level);
  return (
    <div className="flex items-center gap-4">
      <div className="relative h-16 w-32 rounded-md border-4" style={{ borderColor: color }}>
        <div
          className="absolute bottom-0 left-0 right-0 rounded-sm transition-all"
          style={{ height: `${level}%`, background: color, opacity: 0.85 }}
        />
        <div
          className="absolute -right-2 top-1/2 h-6 w-1.5 -translate-y-1/2 rounded-sm"
          style={{ background: color }}
        />
        <div className="absolute inset-0 flex items-center justify-center text-xl font-semibold text-white drop-shadow">
          {level}%
        </div>
      </div>
      <div>
        <div className="text-sm text-gray-500 dark:text-gray-400">Battery now</div>
        <div className="text-lg font-medium" style={{ color }}>
          {level >= 60 ? 'Charged' : level >= 35 ? 'Running low' : 'Depleted'}
        </div>
      </div>
    </div>
  );
}
