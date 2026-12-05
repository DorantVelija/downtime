import { useEffect, useState } from 'react';
import { api } from '../api';

/** "Hey Siri, Downtime": an iPhone Shortcut that talks to the same assistant as the mic. */
export function SiriConnect() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    api
      .importInfo()
      .then((i) => setUrl(i.siriUrls.find((u) => u.includes('192.168.')) ?? i.siriUrls[0] ?? null))
      .catch(() => undefined);
  }, []);
  const steps = [
    'Shortcuts app → + → name it "Downtime" (that is what you say to Siri).',
    'Add "Dictate Text".',
    'Add "Get Contents of URL": the URL below, Method POST, Request Body JSON with a text field "text" = Dictated Text.',
    'Add "Speak Text" with the Contents of URL.',
    'Add "If" Contents of URL contains "?" → "Dictate Text" → "Get Contents of URL" (same URL and JSON body with the new Dictated Text) → "Speak Text". End If.',
  ];
  return (
    <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-300">
      <div>Say "Hey Siri, Downtime", then "add dinner with Ana Friday at 7". It reads it back with the predicted drain and buffer; say "yes" to add it.</div>
      <ol className="list-decimal space-y-1 pl-4">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div>
        <div className="label mb-1">Your URL</div>
        <div className="select-all break-all rounded-lg bg-neutral-100 p-2 font-mono text-[11px] dark:bg-neutral-800">{url ?? 'Start the server to see it'}</div>
        <div className="mt-1 text-neutral-400">Phone and computer on the same Wi-Fi. The token in the URL is the only key: don't share it.</div>
      </div>
    </div>
  );
}
