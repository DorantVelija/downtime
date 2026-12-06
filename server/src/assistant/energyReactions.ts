// What the app does by itself after you say how you feel (tap, voice, or the daily check-in).
import { notify } from '../notifications.js';
import { dateKey } from '../routines/materialize.js';
import { dayWord } from './planner.js';
import { planFixes, listParked, bestRestoreDay, autoFixWeek, restorePreview } from './fixWeek.js';
import { runAutopilotFresh, setEnergyMood } from '../autopilot/recovery.js';

export async function reactToEnergy(level: number): Promise<string> {
  // The autopilot re-sizes today's and tomorrow's recharge time to how you feel.
  setEnergyMood(level);
  const r = await runAutopilotFresh();
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
  let adjusted = '';
  if (r.enabled && level >= 4 && (r.updated || r.removed)) {
    adjusted = `Feeling good, so today and tomorrow need less recharge time: ${[r.updated ? `${n(r.updated, 'block')} shorter` : '', r.removed ? `${n(r.removed, 'block')} removed` : ''].filter(Boolean).join(', ')}.`;
  } else if (r.enabled && level <= 2 && (r.updated || r.created)) {
    adjusted = `Running low, so today and tomorrow get more recharge time: ${[r.created ? `${n(r.created, 'new block')}` : '', r.updated ? `${n(r.updated, 'block')} longer` : ''].filter(Boolean).join(', ')}.`;
  } else if (r.enabled && level === 3 && (r.updated || r.created || r.removed)) {
    adjusted = 'Recharge time back to normal for today and tomorrow.';
  }
  if (adjusted) notify('autopilot', level >= 4 ? 'Less recharge time needed' : level <= 2 ? 'More recharge time' : 'Recharge time back to normal', adjusted, { dedupeKey: `mood-${Date.now()}` });
  const said = await reactRest(level);
  return (adjusted ? ` ${adjusted}` : '') + said;
}

async function reactRest(level: number): Promise<string> {
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);

  if (level >= 4) {
    // Energized: offer back a plan you cancelled earlier, if a day can take it.
    for (const p of listParked()) {
      const best = bestRestoreDay(p, 3);
      if (!best) continue;
      const pre = restorePreview(p, best.date);
      const who = pre?.messages.length ? ` ${pre.messages.map((m) => m.name).join(' and ')} would get the new time:` : '';
      notify('suggestion', `Feeling good: bring back ${p.title}?`, `${dayWord(best.date)} would still end around ${best.after}%.${who}`, {
        dedupeKey: `restore-${p.id}-${dateKey(today)}`,
        action: { type: 'restore', parkedId: p.id, date: best.date, start: pre?.start, messages: pre?.messages },
      });
      return ` You've got energy: want ${p.title} back on ${dayWord(best.date)}? Say "bring back ${p.title.toLowerCase()}".`;
    }
    return '';
  }

  if (level <= 2) {
    // Running low: lighten today and tomorrow. Safe changes happen right away (with Undo)...
    const done = await autoFixWeek({ onlyDates: [dateKey(today), dateKey(tomorrow)] });
    if (done.length) return ` I lightened the next two days: ${done.map((d) => d.message).join(' ')} You can undo it from the notification.`;
    // ...otherwise suggest what needs your yes.
    const plan = planFixes({ onlyDates: [dateKey(today), dateKey(tomorrow)], maxChanges: 2 });
    if (plan.proposals.length > 0) {
      notify('suggestion', 'Low energy: lighten today and tomorrow?', plan.proposals.map((p) => p.summary).join(' '), {
        dedupeKey: `lowenergy-${dateKey(today)}-${today.getHours()}`,
        action: { type: 'fix_week' },
      });
      return ` I found ${plan.proposals.length} way${plan.proposals.length === 1 ? '' : 's'} to lighten the next two days. Say "fix my week" to hear them.`;
    }
  }
  return '';
}

/** Check-in without a tap: with body data (sleep, heart, cycle…), read how you probably
 * feel from the adjusted battery and react exactly as if you had tapped it. Returns false
 * when there's no body data (then the app asks instead). */
export async function autoCheckIn(dedupeKey: string): Promise<boolean> {
  const { getEnergySignals } = await import('../wellbeing.js');
  const { computeWeek } = await import('../scoring/forecast.js');
  const body = getEnergySignals().body;
  if (body.length === 0) return false;
  const battery = computeWeek().batteryNow;
  const level = battery >= 80 ? 4 : battery >= 55 ? 3 : battery >= 30 ? 2 : 1;
  const words = ['', 'very low', 'low', 'okay', 'good'][level];
  const said = await reactToEnergy(level);
  notify('checkin', `Auto check-in: energy looks ${words}`, `From ${body.map((x) => x.label).slice(0, 3).join(', ')}.${said} Tap if it's wrong.`, {
    dedupeKey,
    action: { type: 'energy' },
  });
  return true;
}
