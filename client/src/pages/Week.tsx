import { useEffect, useState } from 'react';
import { api, type EventWithPrediction, type RecoveryBlock, type WeekPayload } from '../api';
import { BatteryGauge } from '../components/BatteryGauge';
import { ForecastStrip } from '../components/ForecastStrip';
import { EventCard } from '../components/EventCard';
import { RatingSheet, type RatingDraft } from '../components/RatingSheet';
import { VoiceCheckin } from '../components/VoiceCheckin';
import { AddEventModal, type AddEventInitial } from '../components/AddEventModal';
import { GoogleCalendarBanner } from '../components/GoogleCalendarBanner';
import { RecoveryBlockCard } from '../components/RecoveryBlockCard';
import { VoiceAddEvent } from '../components/VoiceAddEvent';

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

  async function refresh() {
    const [weekData, eventData, blockData] = await Promise.all([
      api.week(),
      api.events(),
      api.recoveryBlocks(),
    ]);
    setWeek(weekData);
    setEvents(eventData);
    setBlocks(blockData);
  }

  useEffect(() => {
    refresh();
    api.voiceStatus().then((s) => setVoiceConfigured(s.configured));
  }, []);

  if (!week) return <div className="p-8 text-gray-500 dark:text-gray-400">Loading...</div>;

  const acceptedBlocks = blocks.filter((b) => b.status === 'accepted');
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

  return (
    <div className="mx-auto max-w-2xl p-4 lg:max-w-6xl lg:px-8">
      <GoogleCalendarBanner onSynced={refresh} />

      {notice && (
        <div className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-3 text-xs text-amber-700 dark:text-amber-300">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="font-medium">
            ✕
          </button>
        </div>
      )}

      <div className="mt-6 space-y-6 lg:grid lg:grid-cols-[320px_1fr] lg:items-start lg:gap-8 lg:space-y-0">
        <div className="min-w-0 space-y-6">
          <div className="min-w-0 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 shadow-sm">
            <BatteryGauge level={week.batteryNow} />
            <div className="mt-3 text-sm text-gray-500 dark:text-gray-400">
              <span className="font-medium text-gray-900 dark:text-gray-100">{week.mood.mood}</span> this week &mdash; {week.mood.reason}
            </div>
            {week.forecast[0] && (
              <div className="mt-2 flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400">
                  Willingness today
                  <span className="ml-1 text-gray-400 dark:text-gray-500" title="Distinct from battery and free time — a packed mandatory day lowers this even when the calendar still looks open.">
                    (?)
                  </span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-medium ${
                    week.forecast[0].willingness.label === 'High'
                      ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'
                      : week.forecast[0].willingness.label === 'Medium'
                        ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                        : 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                  }`}
                >
                  {week.forecast[0].willingness.label}
                </span>
              </div>
            )}
            <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Weekly budget: {week.budget.spent}% / {week.budget.total}%
            </div>
            <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              This week: {week.commitments.mandatory} mandatory, {week.commitments.optional} optional
            </div>
          </div>

          <div>
            <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">7-day forecast</div>
            <ForecastStrip forecast={week.forecast} />
          </div>

          {blocks.filter((b) => b.status === 'proposed').length > 0 && (
            <div className="space-y-2">
              <div className="text-sm font-medium text-gray-700 dark:text-gray-300">Suggested recovery</div>
              {blocks
                .filter((b) => b.status === 'proposed')
                .map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 text-sm text-gray-900 dark:text-gray-100 shadow-sm"
                  >
                    <span>
                      Block 2h after <span className="font-medium">{b.after_title}</span>
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={() => respondBlock(b.id, 'accepted')}
                        className="rounded bg-violet-600 px-2 py-1 text-xs text-white"
                      >
                        Add
                      </button>
                      <button
                        onClick={() => respondBlock(b.id, 'declined')}
                        className="rounded border border-gray-300 dark:border-gray-600 px-2 py-1 text-xs text-gray-700 dark:text-gray-300"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium text-gray-700 dark:text-gray-300">This week</div>
            <div className="flex gap-3">
              <button onClick={() => setShowVoiceAdd(true)} className="text-sm font-medium text-violet-600 dark:text-violet-400">
                🎙️ Speak to add
              </button>
              <button
                onClick={() => {
                  setAddEventDraft(undefined);
                  setShowAddEvent(true);
                }}
                className="text-sm font-medium text-violet-600 dark:text-violet-400"
              >
                + Add event
              </button>
            </div>
          </div>
          <div className="space-y-2 xl:grid xl:grid-cols-2 xl:gap-3 xl:space-y-0">
            {timeline.map((item) =>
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
                    if (!window.confirm(`Delete "${item.event.title}"? This also removes it from Google Calendar if it's synced there.`)) return;
                    await api.deleteEvent(item.event.id);
                    refresh();
                  }}
                />
              ) : (
                <RecoveryBlockCard
                  key={`b${item.block.id}`}
                  block={item.block}
                  onRemove={() => respondBlock(item.block.id, 'declined')}
                />
              )
            )}
          </div>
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
