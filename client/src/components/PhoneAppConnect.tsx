import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api';

/** Pairing for the Downtime phone app (mobile/, run with Expo Go). The app normally finds
 * the server by itself; this QR is the fallback, e.g. for an installed Android build. */
export function PhoneAppConnect() {
  const [qr, setQr] = useState<string | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    api
      .importInfo()
      .then(async (i) => {
        const url = i.urls[0];
        if (!url) return;
        const b = url.split('/api')[0];
        setBase(b);
        setToken(i.token);
        setQr(await QRCode.toDataURL(JSON.stringify({ downtime: 1, url: b, token: i.token }), { margin: 1, width: 360 }));
      })
      .catch(() => undefined);
  }, []);

  const code = 'rounded bg-neutral-100 px-1 font-mono text-[11px] dark:bg-neutral-800';
  return (
    <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-300">
      <div>
        A companion for your phone: battery and week, rating reminders after plans ("How was dinner?"), a morning check-in, Fix my
        week and commands. On Android it can also keep your battery in a live notification.
      </div>
      <ol className="list-decimal space-y-1 pl-4">
        <li>Install <b>Expo Go</b> from the App Store / Play Store.</li>
        <li>
          On this computer: <span className={code}>cd mobile</span> then <span className={code}>npm start</span>.
        </li>
        <li>Scan the QR code in that terminal: iPhone with the Camera app, Android inside Expo Go.</li>
        <li>Phone and computer on the same Wi-Fi. The app connects by itself; if it asks, scan the code below.</li>
      </ol>
      <div className="flex items-start gap-4">
        {qr ? <img src={qr} alt="Pairing code" className="h-36 w-36 rounded-lg bg-white p-1" /> : <div className="h-36 w-36 rounded-lg bg-neutral-100 dark:bg-neutral-800" />}
        <div className="min-w-0 space-y-1">
          <div className="label">Pairing code</div>
          <div className="break-all font-mono text-[11px]">{base ?? 'Start the server to see it'}</div>
          {token && <div className="text-neutral-400">The code holds your private token: don't share it.</div>}
        </div>
      </div>
    </div>
  );
}
