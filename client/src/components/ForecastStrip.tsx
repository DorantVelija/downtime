import type { DayForecast } from '../api';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function colorFor(level: number): string {
  if (level >= 60) return '#4ade80';
  if (level >= 35) return '#facc15';
  return '#f87171';
}

export function ForecastStrip({ forecast }: { forecast: DayForecast[] }) {
  return (
    // grid, not flex-1 — flex items resist shrinking below their content's width by
    // default, which is exactly what was overflowing the narrow desktop sidebar. A grid
    // wraps cleanly to a second row there instead; on mobile it stays one row of 7.
    <div className="grid grid-cols-7 gap-2 lg:grid-cols-4">
      {forecast.map((day) => {
        const d = new Date(day.date);
        const color = colorFor(day.endOfDayBattery);
        return (
          <div
            key={day.date}
            className="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-2"
          >
            <div className="text-xs text-gray-500 dark:text-gray-400">{WEEKDAY[d.getDay()]}</div>
            <div
              className="flex h-14 w-6 items-end overflow-hidden rounded-sm border"
              style={{ borderColor: color }}
            >
              <div className="w-full" style={{ height: `${day.endOfDayBattery}%`, background: color }} />
            </div>
            <div className="text-xs font-medium" style={{ color }}>
              {day.endOfDayBattery}%
            </div>
          </div>
        );
      })}
    </div>
  );
}
