import { useEffect, useState } from 'react';
import { api, deleteTellsText, type AutopilotSettings, type EventWithPrediction, type RecoveryBlock, type WeekPayload } from '../api';
import { DATA_CHANGED, OPEN_RATING, emitOpenFixWeek, takePendingRating } from '../appEvents';
import { LastNightCard } from '../components/LastNightCard';
import { ParkedPlans } from '../components/ParkedPlans';
import { BatteryGauge, levelLabel } from '../components/BatteryGauge';
import { Icon } from '../components/Icon';
import { ForecastStrip } from '../components/ForecastStrip';
import { EventCard } from '../components/EventCard';
import { RatingSheet, type RatingDraft } from '../components/RatingSheet';
import { VoiceCheckin } from '../components/VoiceCheckin';
import { AddEventModal, type AddEventInitial } from '../components/AddEventModal';
import { GoogleCalendarBanner } from '../components/GoogleCalendarBanner';
import { RecoveryBlockCard } from '../components/RecoveryBlockCard';
import { VoiceAddEvent } from '../components/VoiceAddEvent';

const PREVIEW_COUNT = 5;

type TimelineItem =
  | { kind: 'event'; start: string; event: EventWithPrediction }
  | { kind: 'block'; start: string; block: RecoveryBlock };

export function Week() {
  const [week, setWeek] = useState<WeekPayload | null>(null);
  const [events, setEvents] = useState<EventWithPrediction[]>([]);
  const [blocks, setBlocks] = useState<RecoveryBlock[]>([]);
  const [ratingTarget, setRatingTarget] = useState<EventWithPrediction | null>(null);
  const [ratingDraft, setRatingDraft] = useState<Partial<RatingDraft> | undefined>(undefined);
  const [voiceTarget, setVoiceTarget] = useState<EventWithPrediction | null>(null);
  const [voiceConfigured, setVoiceConfigured] = useState(false);
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [showVoiceAdd, setShowVoiceAdd] = useState(false);
  const [addEventDraft, setAddEventDraft] = useState<AddEventInitial | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [autopilot, setAutopilot] = useState<AutopilotSettings | null>(null);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  async function refresh() {
    const [weekData, eventData, blockData, autopilotData] = await Promise.all([
      api.week(),
      api.events(),
      api.recoveryBlocks(),
      api.autopilot(),
    ]);
    setWeek(weekData);
    setEvents(eventData);
    setBlocks(blockData);
    setAutopilot(autopilotData.settings);
  }

  async function openRatingFor(eventId: number, voice: boolean, canVoice: boolean) {
    try {
      const event = await api.event(eventId);
      if (voice && canVoice) {
        setVoiceTarget(event);
      } else {
        setRatingDraft(undefined);
        setRatingTarget(event);
      }
    } catch {
      setNotice('That event no longer exists.');
    }
  }

  useEffect(() => {
    refresh();
    let canVoice = false;
    api.voiceStatus().then((s) => {
      canVoice = s.configured;
      setVoiceConfigured(s.configured);
      const pending = takePendingRating(); // "Rate now" pressed while another tab was open
      if (pending) openRatingFor(pending.eventId, pending.voice, canVoice);
    });

    // The voice assistant and the autopilot change data from outside this page.
    const onChanged = () => refresh();
    const onOpenRating = () => {
      const pending = takePendingRating();
      if (pending) openRatingFor(pending.eventId, pending.voice, canVoice);
    };
    window.addEventListener(DATA_CHANGED, onChanged);
    window.addEventListener(OPEN_RATING, onOpenRating);
    // Stay in sync with the clock: battery recovers / events pass while the tab is open.
    const tick = setInterval(() => {
      if (!document.hidden) refresh();
    }, 60_000);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(DATA_CHANGED, onChanged);
      window.removeEventListener(OPEN_RATING, onOpenRating);
      window.removeEventListener('focus', onFocus);
      clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!week) return <div className="p-8 text-sm text-neutral-400">Loading…</div>;

  // Same window as the events list (today onward), so old blocks don't pile up on top.
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const acceptedBlocks = blocks.filter((b) => b.status === 'accepted' && new Date(b.end) >= todayStart);
  const timeline: TimelineItem[] = [
    ...events.map((event): TimelineItem => ({ kind: 'event', start: event.start, event })),
    ...acceptedBlocks.map((block): TimelineItem => ({ kind: 'block', start: block.start, block })),
  ].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  async function submitRating(
    draft: RatingDraft & { drainPersonIds: number[]; highlightPersonIds: number[] },
    source: 'manual' | 'voice' = 'manual'
  ) {
    if (!ratingTarget) return;
    await api.rateEvent(ratingTarget.id, { ...draft, source });
    await refresh();
  }

  async function respondBlock(blockId: number, status: 'accepted' | 'declined') {
    const result = await api.respondRecoveryBlock(blockId, status);
    if (result.googleError) {
      setNotice(
        status === 'accepted'
          ? `Saved here, but couldn't add the buffer to Google Calendar: ${result.googleError}`
          : `Removed here, but couldn't remove it from Google Calendar: ${result.googleError}`
      );
    }
    refresh();
  }

  async function logEnergy(level: number) {
    const r = await api.logEnergy(level);
    if (r.followUp) setNotice(r.followUp);
    refresh();
  }

  async function resizeBlock(block: RecoveryBlock, deltaMinutes: number) {
    const current = Math.round((new Date(block.end).getTime() - new Date(block.start).getTime()) / 60_000);
    await api.resizeRecoveryBlock(block.id, current + deltaMinutes);
    refresh();
  }

  async function toggleAutopilot() {
    if (!autopilot) return;
    setAutopilotBusy(true);
    const result = await api.saveAutopilot({ enabled: !autopilot.enabled });
    setAutopilotBusy(false);
    setNotice(
      result.settings.enabled
        ? `Autopilot on: ${result.lastRun.created} new recharge block${result.lastRun.created === 1 ? '' : 's'} added.`
        : `Autopilot off: ${result.lastRun.removed} recharge block${result.lastRun.removed === 1 ? '' : 's'} it added removed. Turn it on to add them back.`
    );
    refresh();
  }

  const upcomingBlocks = acceptedBlocks.filter((b) => new Date(b.end) > new Date());
  const proposed = blocks.filter((b) => b.status === 'proposed');
  const anyRed = week.forecast.some((d) => d.overbooked);
  const shown = showAll ? timeline : timeline.slice(0, PREVIEW_COUNT);
  const willingness = week.forecast[0]?.willingness.label;
  const FEELINGS = [
    { level: 1, icon: 'sentiment_very_dissatisfied', label: 'Exhausted' },
    { level: 2, icon: 'sentiment_dissatisfied', label: 'Low' },
    { level: 3, icon: 'sentiment_neutral', label: 'Okay' },
    { level: 4, icon: 'sentiment_satisfied', label: 'Good' },
    { level: 5, icon: 'sentiment_very_satisfied', label: 'Great' },
  ];

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 lg:max-w-5xl lg:px-8">
      <GoogleCalendarBanner onSynced={refresh} />

      <div className="mb-5 flex items-end justify-between">
        <div>
          <div className="text-xs text-neutral-400">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <h1 className="text-2xl font-semibold tracking-tight">Your week</h1>
        </div>
        <button
          onClick={async () => {
            const b = await api.briefingNow();
            setNotice(b.body);
          }}
          className="icon-btn"
          title="Brief me"
        >
          <Icon name="wb_sunny" />
        </button>
      </div>

      {notice && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl bg-neutral-900 px-4 py-3 text-sm text-neutral-100 dark:bg-white dark:text-neutral-900">
          <Icon name="info" size={18} className="mt-0.5 opacity-60" />
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} className="opacity-60 hover:opacity-100" aria-label="Dismiss">
            <Icon name="close" size={18} />
          </button>
        </div>
      )}

      <div className="space-y-4 lg:grid lg:grid-cols-[340px_1fr] lg:items-start lg:gap-6 lg:space-y-0">
        <div className="space-y-4">
          <div className="card">
            <div className="flex items-center gap-5">
              <BatteryGauge level={week.batteryNow} />
              <div className="min-w-0 space-y-2">
                <div>
                  <div className="label">Battery</div>
                  <div className="text-lg font-medium">{levelLabel(week.batteryNow)}</div>
                </div>
                {willingness && (
                  <div>
                    <div className="label">Up for plans</div>
                    <div className="text-sm">{willingness}</div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 flex justify-between rounded-xl bg-neutral-50 p-1 dark:bg-neutral-800/60">
              {FEELINGS.map((f) => {
                const active = week.signals.selfReport?.level === f.level;
                return (
                  <button
                    key={f.level}
                    title={f.label}
                    onClick={() => logEnergy(f.level)}
                    className={`flex flex-1 justify-center rounded-lg py-1.5 transition ${
                      active ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-700 dark:text-white' : 'text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Icon name={f.icon} size={22} fill={active} />
                  </button>
                );
              })}
            </div>
            {week.signals.reasons.length > 0 && (
              <div className="mt-2 text-xs text-neutral-400" title={week.signals.reasons.join('; ')}>
                Adjusted from {week.modelBattery}%: {week.signals.reasons[0]}
                {week.signals.reasons.length > 1 && ` +${week.signals.reasons.length - 1} more`}
              </div>
            )}
            <LastNightCard signals={week.signals} onSaved={refresh} />
          </div>

          <div className="card">
            <div className="mb-2 flex items-center justify-between">
              <span className="label">Next 7 days</span>
              <button
                onClick={emitOpenFixWeek}
                className={`btn px-2.5 py-1 text-xs ${
                  anyRed ? 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400' : 'btn-ghost'
                }`}
              >
                <Icon name="auto_fix_high" size={16} />
                Fix
              </button>
            </div>
            <ForecastStrip forecast={week.forecast} />
          </div>

          {autopilot && (
            <div className="card flex items-center gap-3 py-3">
              <Icon name="shield_moon" className={autopilot.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-400'} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">Autopilot</div>
                <div className="text-xs text-neutral-400">
                  {autopilot.enabled ? `${upcomingBlocks.length} recharge block${upcomingBlocks.length === 1 ? '' : 's'} protected` : 'Off'}
                </div>
              </div>
              <button
                onClick={toggleAutopilot}
                disabled={autopilotBusy}
                aria-label="Toggle autopilot"
                className={`relative h-6 w-10 flex-shrink-0 rounded-full transition ${autopilot.enabled ? 'bg-emerald-500' : 'bg-neutral-200 dark:bg-neutral-700'}`}
              >
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${autopilot.enabled ? 'left-[18px]' : 'left-0.5'}`} />
              </button>
            </div>
          )}

          <ParkedPlans />

          {proposed.map((b) => (
            <div key={b.id} className="card flex items-center gap-3 py-3 text-sm">
              <Icon name="spa" className="text-emerald-600" />
              <span className="min-w-0 flex-1 truncate">Recharge after {b.after_title}?</span>
              <button onClick={() => respondBlock(b.id, 'accepted')} className="btn-primary px-3 py-1 text-xs">
                Add
              </button>
              <button onClick={() => respondBlock(b.id, 'declined')} className="icon-btn h-7 w-7" aria-label="Dismiss">
                <Icon name="close" size={16} />
              </button>
            </div>
          ))}
        </div>

        <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between">
            <span className="label">Coming up</span>
            <div className="flex gap-1">
              <button onClick={() => setShowVoiceAdd(true)} className="icon-btn" title="Speak to add">
                <Icon name="mic" />
              </button>
              <button
                onClick={() => {
                  setAddEventDraft(undefined);
                  setShowAddEvent(true);
                }}
                className="icon-btn bg-neutral-900 text-white hover:bg-neutral-700 hover:text-white dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                title="Add event"
              >
                <Icon name="add" />
              </button>
            </div>
          </div>

          {timeline.length === 0 && (
            <div className="card py-10 text-center text-sm text-neutral-400">
              <Icon name="event_available" size={28} className="mb-2 block" />
              Nothing planned
            </div>
          )}

          <div className="space-y-2">
            {shown.map((item) =>
              item.kind === 'event' ? (
                <EventCard
                  key={`e${item.event.id}`}
                  event={item.event}
                  onLog={() => {
                    setRatingDraft(undefined);
                    setRatingTarget(item.event);
                  }}
                  onVoiceCheckin={voiceConfigured ? () => setVoiceTarget(item.event) : undefined}
                  onDelete={async () => {
                    const tells = deleteTellsText(item.event);
                    if (new Date(item.event.end) > new Date()) {
                      // Not happened yet: cancelled (kept under Parked plans), and the people on it are told.
                      if (
                        !window.confirm(
                          `Cancel "${item.event.title}"?\n\nIt comes off your calendar (and Google Calendar) and stays under Parked plans, so you can bring it back.${tells ? `\n\n${tells}` : ''}`
                        )
                      )
                        return;
                      const r = await api.cancelEvent(item.event.id).catch((e) => ({ ok: false, message: String(e) }));
                      if (r.message) window.alert(r.message);
                    } else {
                      if (!window.confirm(`Delete "${item.event.title}"?`)) return;
                      await api.deleteEvent(item.event.id);
                    }
                    refresh();
                  }}
                />
              ) : (
                <RecoveryBlockCard
                  key={`b${item.block.id}`}
                  block={item.block}
                  onRemove={() => respondBlock(item.block.id, 'declined')}
                  onResize={(delta) => resizeBlock(item.block, delta)}
                />
              )
            )}
          </div>

          {timeline.length > PREVIEW_COUNT && (
            <button onClick={() => setShowAll((v) => !v)} className="btn-ghost mt-2 w-full">
              {showAll ? 'Show less' : `Show all ${timeline.length}`}
              <Icon name={showAll ? 'expand_less' : 'expand_more'} size={18} />
            </button>
          )}
        </div>
      </div>

      {ratingTarget && (
        <RatingSheet
          event={ratingTarget}
          initial={ratingDraft}
          onClose={() => setRatingTarget(null)}
          onSubmit={(draft) => submitRating(draft, ratingDraft ? 'voice' : 'manual')}
        />
      )}

      {voiceTarget && (
        <VoiceCheckin
          event={voiceTarget}
          onClose={() => setVoiceTarget(null)}
          onDraftReady={(draft) => {
            setVoiceTarget(null);
            setRatingDraft(draft);
            setRatingTarget(voiceTarget);
          }}
        />
      )}

      {showAddEvent && (
        <AddEventModal onClose={() => setShowAddEvent(false)} onCreated={refresh} initial={addEventDraft} />
      )}

      {showVoiceAdd && (
        <VoiceAddEvent
          onClose={() => setShowVoiceAdd(false)}
          onDraftReady={(draft) => {
            setShowVoiceAdd(false);
            setAddEventDraft(draft);
            setShowAddEvent(true);
          }}
        />
      )}
    </div>
  );
}
