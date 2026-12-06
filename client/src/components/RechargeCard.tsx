import { useEffect, useState } from 'react';
import { api, type RechargeInfo } from '../api';
import { Icon } from './Icon';

/** What the app has learned about how you recharge (per idea: how you were the next day),
 * and the city used to swap "a walk outside" for an indoor idea when it's going to rain. */
export function RechargeCard() {
  const [info, setInfo] = useState<RechargeInfo | null>(null);
  const [city, setCity] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .recharge()
      .then((i) => {
        setInfo(i);
        setCity(i.weatherCity?.name ?? '');
      })
      .catch(() => undefined);
  }, []);
  if (!info) return null;

  async function saveCity(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.setWeatherCity(city);
      setMsg(r.city ? `Using the weather for ${r.city.name}.` : 'Weather checks are off.');
      if (r.city) setCity(r.city.name);
    } catch (err) {
      const text = String(err instanceof Error ? err.message : err);
      setMsg(text.match(/"error":"([^"]+)"/)?.[1] ?? "Couldn't save the city.");
    } finally {
      setBusy(false);
    }
  }

  const max = Math.max(1, ...info.learned.map((m) => Math.abs(m.effect)));
  return (
    <section className="card">
      <div className="label mb-3 flex items-center gap-1.5">
        <Icon name="battery_charging_full" size={16} /> What recharges you
      </div>
      {info.learned.length > 0 ? (
        <div className="space-y-1.5">
          {info.learned.map((m) => (
            <div key={m.method} className="flex items-center gap-2 text-sm">
              <div className="w-36 truncate capitalize">
                {m.label}
                {info.best?.method === m.method && <span className="ml-1 text-[10px] font-medium uppercase text-emerald-600 dark:text-emerald-400">best</span>}
              </div>
              <div className="h-2 flex-1 rounded-full bg-neutral-100 dark:bg-neutral-700">
                <div className={`h-2 rounded-full ${m.effect >= 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${Math.max(4, (Math.abs(m.effect) / max) * 100)}%` }} />
              </div>
              <div className="w-28 text-right text-xs text-neutral-500 dark:text-neutral-400">
                {m.effect >= 0 ? '+' : ''}
                {Math.round(m.effect)}% next day · {m.n}×
              </div>
            </div>
          ))}
          <div className="pt-1 text-xs text-neutral-500 dark:text-neutral-400">
            From your HRV the next day and your energy check-ins after each recharge block. The forecast uses each idea's own rate, and the best one is suggested first.
          </div>
        </div>
      ) : (
        <div className="text-sm text-neutral-500 dark:text-neutral-400">
          Still learning.{' '}
          {info.yours.length
            ? `For now the app takes turns suggesting ${info.yours.map((m) => m.label).join(', ')}. After a few recharge blocks it compares your next-day HRV and energy check-ins for each, and suggests what works best first.`
            : 'Pick how you like to recharge under Preferences, and the app will learn which works best for you.'}
        </div>
      )}

      <form onSubmit={saveCity} className="mt-4">
        <div className="text-sm">Your city, for the weather</div>
        <div className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
          When rain is expected, “a walk outside” becomes your next indoor idea. Only the city’s location goes to Open-Meteo, a free weather service. Leave it empty to turn this off.
        </div>
        <div className="flex gap-2">
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="e.g. Skopje"
            className="flex-1 rounded-md border border-neutral-300 bg-white p-2 text-sm text-neutral-900 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
          />
          <button disabled={busy} className="btn-primary px-3 py-1.5 text-xs">
            Save
          </button>
        </div>
        {msg && <div className="mt-2 text-xs text-emerald-600 dark:text-emerald-400">{msg}</div>}
      </form>
    </section>
  );
}
