import type { DayForecast } from '../api';
import { emitOpenDay } from '../appEvents';
import { levelColor } from './BatteryGauge';

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** Seven slim bars; tap one to see why it ends where it does. */
export function ForecastStrip({ forecast }: { forecast: DayForecast[] }) {
  const today = new Date().toDateString();
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {forecast.map((day) => {
        const d = new Date(`${day.date}T12:00:00`);
        const isToday = d.toDateString() === today;
        return (
          <button
            key={day.date}
            type="button"
            onClick={() => emitOpenDay(day.date)}
            title={`${d.toLocaleDateString(undefined, { weekday: 'long' })}: ends around ${day.endOfDayBattery}%`}
            className="group flex flex-col items-center gap-1.5 rounded-xl py-1.5 transition hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <div className="flex h-16 w-2.5 items-end overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
              <div
                className="w-full rounded-full transition-all"
                style={{ height: `${Math.max(4, day.endOfDayBattery)}%`, background: levelColor(day.endOfDayBattery) }}
              />
            </div>
            <span className={`text-[11px] tabular-nums ${isToday ? 'font-semibold text-neutral-900 dark:text-white' : 'text-neutral-400'}`}>
              {WEEKDAY[d.getDay()]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
