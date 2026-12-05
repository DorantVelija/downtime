import { db } from '../db/client.js';

export interface AutopilotSettings {
  /** Master switch. Off = the app only predicts, it never writes blocks by itself. */
  enabled: boolean;
  /** Predicted drain (% battery) at or above which an event gets a buffer after it. */
  costThreshold: number;
  /** Also protect an evening on days the forecast says you'll end below 40%. */
  protectRedDays: boolean;
  /** Put the blocks on your real Google Calendar (as private "Busy" events). */
  pushToGoogle: boolean;
  /** Move or shorten your own plans by itself when a day goes red (with Undo). Never cancels. */
  autoFix: boolean;
}

export const DEFAULT_AUTOPILOT: AutopilotSettings = {
  enabled: true,
  costThreshold: 40,
  protectRedDays: true,
  pushToGoogle: true,
  autoFix: true,
};

export function getAutopilotSettings(): AutopilotSettings {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'autopilot'").get() as { value: string } | undefined;
  if (!row) return { ...DEFAULT_AUTOPILOT };
  try {
    return { ...DEFAULT_AUTOPILOT, ...(JSON.parse(row.value) as Partial<AutopilotSettings>) };
  } catch {
    return { ...DEFAULT_AUTOPILOT };
  }
}

export function saveAutopilotSettings(patch: Partial<AutopilotSettings>): AutopilotSettings {
  const next = { ...getAutopilotSettings(), ...patch };
  next.costThreshold = Math.max(10, Math.min(90, Number(next.costThreshold) || DEFAULT_AUTOPILOT.costThreshold));
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES ('autopilot', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(next));
  return next;
}
