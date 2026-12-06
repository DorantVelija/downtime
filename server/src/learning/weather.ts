// Rain check for outdoor recharge ideas ("a walk outside"), from Open-Meteo: free, no API
// key. Only the coordinates of the city you set in Settings are sent; until you set one,
// nothing is called and suggestions ignore the weather.
import { getPreferences } from '../routes/preferences.js';
import { db } from '../db/client.js';

/** Presentation demo (demo/presentation.ts): rain is simulated for two days. */
function demoRainUntil(): number {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'demo_rain'").get() as { value: string } | undefined;
  return row ? Number(row.value) || 0 : 0;
}

export interface WeatherCity {
  name: string;
  lat: number;
  lon: number;
}

type Hour = { p: number | null; mm: number | null };
let cache: { key: string; at: number; hours: Map<string, Hour> | null } | null = null;
let testHours: Map<string, Hour> | null = null;

/** Tests only: pretend this is the forecast ("2026-12-06T18" UTC hour -> rain). */
export function setTestForecast(hours: Record<string, { p?: number; mm?: number }> | null): void {
  testHours = hours ? new Map(Object.entries(hours).map(([k, v]) => [k, { p: v.p ?? null, mm: v.mm ?? null }])) : null;
}

export function weatherCity(): WeatherCity | null {
  const c = getPreferences().weatherCity;
  return c && Number.isFinite(c.lat) && Number.isFinite(c.lon) ? c : null;
}

async function hourly(): Promise<Map<string, Hour> | null> {
  if (testHours) return testHours;
  const city = weatherCity();
  if (!city) return null;
  const key = `${city.lat.toFixed(2)},${city.lon.toFixed(2)}`;
  // An hour per fetch; a failed fetch is retried after 10 minutes.
  if (cache && cache.key === key && Date.now() - cache.at < (cache.hours ? 3_600_000 : 600_000)) return cache.hours;
  let hours: Map<string, Hour> | null = null;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&hourly=precipitation_probability,precipitation&forecast_days=3&timezone=UTC`;
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const data = (await r.json()) as { hourly?: { time: string[]; precipitation_probability?: (number | null)[]; precipitation?: (number | null)[] } };
      const h = data.hourly;
      if (h?.time?.length) {
        hours = new Map();
        h.time.forEach((t, i) => hours!.set(t.slice(0, 13), { p: h.precipitation_probability?.[i] ?? null, mm: h.precipitation?.[i] ?? null }));
      }
    }
  } catch (err) {
    console.warn('[weather] forecast failed:', err instanceof Error ? err.message : err);
  }
  cache = { key, at: Date.now(), hours };
  return hours;
}

/** True if rain is likely at any point in [start, end); null if we don't know (no city set,
 * too far ahead, or the forecast couldn't be fetched). */
export async function rainDuring(start: string, end: string): Promise<boolean | null> {
  if (!testHours && Date.parse(start) < demoRainUntil()) return true;
  const hours = await hourly();
  if (!hours) return null;
  let known = false;
  const t = new Date(start);
  t.setUTCMinutes(0, 0, 0);
  for (; t.getTime() < new Date(end).getTime(); t.setUTCHours(t.getUTCHours() + 1)) {
    const h = hours.get(t.toISOString().slice(0, 13));
    if (!h) continue;
    known = true;
    if ((h.p ?? 0) >= 60 || (h.mm ?? 0) >= 0.5) return true;
  }
  return known ? false : null;
}

/** "Skopje" -> its coordinates (Open-Meteo's geocoding). Null if not found. */
export async function geocodeCity(name: string): Promise<(WeatherCity & { country?: string }) | null> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`;
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`geocoding failed (${r.status})`);
  const data = (await r.json()) as { results?: { name: string; latitude: number; longitude: number; country?: string }[] };
  const hit = data.results?.[0];
  return hit ? { name: hit.name, lat: hit.latitude, lon: hit.longitude, country: hit.country } : null;
}
