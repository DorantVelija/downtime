import cron from 'node-cron';
import { notify } from '../notifications.js';
import { buildBriefing, findRebalance, dayWord, isMovable } from '../assistant/planner.js';
import { computeWeek } from '../scoring/forecast.js';
import { dateKey } from '../routines/materialize.js';
import { planFixes, autoFixWeek } from '../assistant/fixWeek.js';
import { autoCheckIn } from '../assistant/energyReactions.js';

/** 08:00 every day: morning briefing. 21:00: heads-up only if tomorrow is in the red.
 * Every 2h: if a day goes red and a plan could be moved to fix it, suggest it once. */
export function startBriefingScheduler(): void {
  cron.schedule('0 8 * * *', async () => {
    try {
      const b = buildBriefing('morning');
      notify('briefing', b.title, b.body, { dedupeKey: `briefing-morning-${dateKey(new Date())}` });
      // With body data (sleep, heart, cycle...) the app checks in for you; without it, it asks.
      if (!(await autoCheckIn(`checkin-${dateKey(new Date())}`))) {
        notify('checkin', "How's your energy this morning?", "Tap one: it adjusts today's plan.", {
          dedupeKey: `checkin-${dateKey(new Date())}`,
          action: { type: 'energy' },
        });
      }
    } catch (err) {
      console.warn('[briefing] morning failed:', err instanceof Error ? err.message : err);
    }
  });

  cron.schedule('0 21 * * *', () => {
    try {
      const tomorrow = computeWeek().forecast[1];
      if (!tomorrow?.overbooked) return;
      const b = buildBriefing('evening');
      notify('briefing', b.title, b.body, { dedupeKey: `briefing-evening-${dateKey(new Date())}` });
    } catch (err) {
      console.warn('[briefing] evening failed:', err instanceof Error ? err.message : err);
    }
  });

  cron.schedule('15 */2 * * *', async () => {
    try {
      // Safe changes (move/shorten your own plans) happen by themselves, with Undo...
      await autoFixWeek();
      // ...and whatever is left (cancelling, plans with others) is offered for review.
      const plan = planFixes();
      if (plan.proposals.some((p) => p.canApply)) {
        notify('suggestion', `${plan.redBefore.map(dayWord).join(', ')} ${plan.redBefore.length === 1 ? 'is' : 'are'} overbooked`, `${plan.message} Tap Review to see each change and its impact.`, {
          dedupeKey: `fixweek-${plan.proposals.map((p) => `${p.eventId}${p.action}${p.toDate ?? ''}`).join('-')}`,
          action: { type: 'fix_week' },
        });
        return;
      }
      const r = findRebalance();
      if (!r) return;
      if (!isMovable(r.event)) {
        notify(
          'briefing',
          `${dayWord(r.fromDate)} is overbooked`,
          `${r.event.title} is the heaviest optional plan. Rescheduling it to ${dayWord(r.toDate)} with the others would leave both days OK.`,
          { eventId: r.event.id, dedupeKey: `rebalance-${r.event.id}-${r.toDate}` }
        );
        return;
      }
      notify(
        'suggestion',
        `${dayWord(r.fromDate)} is overbooked`,
        `Moving ${r.event.title} to ${dayWord(r.toDate)} would leave both days OK (${dayWord(r.toDate)} would end around ${r.toBattery}%). ` +
          `Say "move ${r.event.title.toLowerCase()} to ${dayWord(r.toDate)}" or tap below.`,
        { eventId: r.event.id, dedupeKey: `rebalance-${r.event.id}-${r.toDate}` }
      );
    } catch (err) {
      console.warn('[briefing] rebalance failed:', err instanceof Error ? err.message : err);
    }
  });

  // 10:00: add good time, not just block bad time. Someone who energizes you that you haven't
  // seen in weeks (on a green day), and a parked plan that fits again. At most one of each.
  cron.schedule('0 10 * * *', async () => {
    try {
      const { suggestChargers, suggestRestores } = await import('../assistant/chargers.js');
      suggestChargers(1);
      suggestRestores(1);
    } catch (err) {
      console.warn('[briefing] good-time suggestions failed:', err instanceof Error ? err.message : err);
    }
  });

  console.log('[scheduler] briefings (08:00, 21:00), good-time ideas (10:00) and rebalance suggestions (every 2h) started');
}
