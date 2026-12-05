import { useEffect, useState } from 'react';
import { api } from '../api';

const EXAMPLE = `{
  "source": "shortcuts",
  "sleepHours": 6.5,
  "steps": 8200,
  "restingHr": 58,
  "hrv": 42,
  "phoneScreenMinutes": 230,
  "phoneBeforeBedMinutes": 40
}`;

/** How to feed sleep / watch / phone screen-time data in automatically. */
export function WellnessConnect() {
  const [info, setInfo] = useState<{ token: string; urls: string[] } | null>(null);
  useEffect(() => {
    api.importInfo().then(setInfo).catch(() => undefined);
  }, []);
  const pcUrl = info?.urls[0] ?? 'http://<your-PC-IP>:4000/api/wellbeing/import?token=…';
  const code = 'rounded bg-neutral-100 px-1 font-mono text-[11px] dark:bg-neutral-900';
  return (
    <section>
      <div className="mb-1 text-lg font-medium text-neutral-900 dark:text-neutral-100">⌚ Connect wellness apps</div>
      <div className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
        Sleep, steps, heart rate and phone screen time adjust your battery each morning. Any app that can send a web request works;
        everything stays on your computer.
      </div>
      <div className="space-y-3 text-xs text-neutral-700 dark:text-neutral-300">
        <div>
          <div className="font-medium">Your phone must reach this computer</div>
          Same Wi-Fi. Use this URL (it includes your secret token; other devices can't reach anything else):
          <div className="mt-1 select-all break-all rounded bg-neutral-100 p-1.5 font-mono text-[11px] dark:bg-neutral-900">{pcUrl}</div>
          {info && info.urls.length > 1 && <div className="mt-1 text-neutral-400">Other network addresses: {info.urls.slice(1).map((u) => u.split('/api')[0]).join(', ')}</div>}
          Windows may ask to allow Node through the firewall: allow it on <b>private</b> networks only.
        </div>
        <div>
          <div className="font-medium">iPhone / Apple Watch: Health Auto Export</div>
          Install "Health Auto Export", add a <b>REST API</b> automation to the URL above, JSON format, metrics: Sleep Analysis, Step Count,
          Exercise Minutes, Resting Heart Rate, Heart Rate Variability. Daily is enough.
        </div>
        <div>
          <div className="font-medium">iPhone Screen Time: Shortcuts</div>
          Apple doesn't let apps read Screen Time directly. Make a personal automation (e.g. every morning at 8:00) that asks "Screen time
          yesterday (min)?" and "Phone in bed (min)?", then <i>Get Contents of URL</i> (POST, JSON) with the fields below. Or just type
          the numbers on the Week tab under "Last night &amp; today".
        </div>
        <div>
          <div className="font-medium">Android / Fitbit / Garmin / Oura / sleep apps</div>
          Use an automation app (Tasker, MacroDroid, or a "Health Connect" webhook app) to POST the same JSON, or use IFTTT/Zapier
          with a tunnel. Digital Wellbeing minutes go in <span className={code}>phoneScreenMinutes</span>.
        </div>
        <div>
          <div className="font-medium">JSON it accepts</div>
          <pre className="mt-1 overflow-x-auto rounded bg-neutral-100 p-2 font-mono text-[11px] dark:bg-neutral-900">{EXAMPLE}</pre>
          Every field is optional; <span className={code}>date</span> (YYYY-MM-DD) defaults to today. Health Auto Export's own format is
          detected automatically.
        </div>
        <div>
          <div className="font-medium">Laptop scrolling (incl. right before bed)</div>
          Turn on "Track scrolling time" in the browser extension's popup. It counts minutes per hour on social/video sites only.
        </div>
      </div>
    </section>
  );
}
