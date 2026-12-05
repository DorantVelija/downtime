# Social Battery Calendar

Predicts how much energy your next event will cost you, learns from how you actually rate
it afterward, and passively reads your WhatsApp patterns and voice check-ins to get sharper
without you lifting a finger.

## What's in here

- **`server/`** — Node/Express API + SQLite + the scoring engine (additive cost model,
  battery simulation, person scores with shrinkage) + a real `node-cron` scheduler that
  automatically finds events that ended 15 minutes ago and nudges you to rate them.
- **`client/`** — React + Vite PWA, responsive: a mobile layout (bottom tab bar, single
  column) below the `lg` breakpoint, a desktop layout (left sidebar nav, multi-column
  dashboard) above it. Four tabs: **Week** (battery gauge, willingness indicator, 7-day
  forecast, mandatory/optional-tagged event cards, recovery blocks shown inline on the
  timeline), **People** (chargers/drainers, fun-but-draining quadrant, manually-tagged
  "energizes you" / "don't like" people, WhatsApp-derived personality reads), **Log**
  (history, unrated queue, stats), **Settings** (social preferences, recurring routines).
- **Onboarding quiz + routines**: a short quiz right after first sign-in personalizes
  starting predictions (never a fixed introvert/extrovert label — editable anytime in
  Settings, and increasingly outweighed by your actual ratings as they accumulate). Settings
  also manages recurring routines (work, uni, commuting, chores, sleep, etc.) — set once with
  days/time/duration/mandatory-or-flexible, and they materialize into your calendar
  automatically every week via the same prediction pipeline as any other event. A day packed
  with mandatory routines lowers "willingness," a signal kept distinct from raw battery and
  free time — the app can show the calendar as open while still flagging that you probably
  don't have it in you for an extra plan.
- **Sign in with Google doubles as login** — once `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`
  are set, the whole app is gated behind "Sign in with Google," and that same sign-in is
  what connects your calendar. No separate accounts/passwords — single-user by design.
- **Speak to add** — tap the mic on the Week tab and say something like "I was with Besart
  and Arbresha, we had dinner, it was loud, from 7 to 9pm." It transcribes (browser
  SpeechRecognition, no key needed), extracts activity type, tags, timespan, and fuzzy-matches
  spoken names against your existing people (misheard "Arbresh" still matches "Arbresha");
  unmatched names show as "(new)" chips. Nothing saves until you confirm the pre-filled form.
- **`extension/`** — a Chrome extension that passively reads WhatsApp Web in the background
  while you have a chat open, turns it into messaging signals (reply speed, initiation,
  dryness, enthusiasm) and a one-time "personality read," and pushes both into the backend.
  Raw message text is never stored — only the computed numbers and a short label survive.

Everything runs locally against SQLite. Three external services are optional and the app
works with zero keys if you skip them:

- **Google Calendar** — read-only sync of your real events, auto-refreshed every 15 minutes
  by a cron job, same cadence the original spec gave n8n. Without it, you're working from
  seeded data plus whatever you add with "+ Add event".
- **ElevenLabs** — in-browser voice conversation for post-event check-ins (talk instead of
  tapping stars). Without a key, use the regular tap-to-rate flow.
- **Anthropic/OpenAI** — real LLM labelling of event descriptions and WhatsApp personality
  reads. Without a key, a rule-based mock does the same job, just less precisely.

Events don't have to come from a calendar at all — the Week tab's **"+ Add event"** button
lets you log anything unplanned (title, time, duration, type, who was there, adding new
people on the fly), which goes through the exact same prediction/scoring pipeline.

## Automation: what runs by itself

The loop is **sync → predict → protect → nudge → learn**, with no button presses needed:

- **Autopilot recovery blocks** (`server/src/autopilot/`). Every 15 min, after every calendar
  sync, and whenever an event is added, deleted or rated, the autopilot re-predicts the week
  and keeps recharge time on the calendar on its own:
  - Every event predicted to drain ≥ the threshold (default 40%) gets a buffer right after it,
    sized by how draining it is (1h–3h). The buffer is clipped so it never overlaps the next
    event and never runs past 23:00.
  - Days forecast to end below 40% ("red days") get a protected evening.
  - If an event moves, its block moves with it. If an event stops being draining or is
    deleted, the untouched block is removed again.
  - Blocks go to Google Calendar as private "Busy" events, and are moved or removed there too.
    They're tagged, so the pull sync never re-imports them as meetings.
  - **Manual override always wins.** If you remove a block (in the app, or by voice), it is never
    re-added. If you resize one (±30m), it keeps your length. Settings → Autopilot has the master
    switch, the threshold slider, red-day protection and Google push.
- **Post-event nudges** are stored as notifications (deduped, so a restart doesn't repeat them).
  The app shows them as toasts plus desktop notifications, with **Rate now** / **Check in by voice**.
- **Voice commands** (the 🎙️ button, bottom-right on every tab). It works with zero keys
  (browser speech recognition plus spoken replies). Examples: "how's my battery", "what does my
  week look like", "add dinner with Ana Friday at 7", "should I go to the party Saturday?",
  "block 2 hours after the offsite", "remove the buffer on Thursday", "cancel lunch tomorrow"
  (asks for a spoken yes), "the dinner was fun but draining" (logs a rating), "turn off autopilot".
  The logic lives in `server/src/assistant/commands.ts` (`POST /api/voice/command`).
  For a hands-free ElevenLabs conversation instead, run `npm run create-assistant` in `server/`
  and put the printed `ELEVENLABS_ASSISTANT_AGENT_ID` in `.env`. The agent calls the same
  endpoint through its `app_command` client tool.
- **Energy signals** (`server/src/wellbeing.ts`) adjust the calendar-model battery and
  willingness. The Week tab says why the number moved.
  - **Self-report:** tap an emoji on the Week tab, or say "I'm exhausted".
  - **Scrolling:** opt-in minutes on social/video sites from the extension, with late-night
    scrolling counting extra.
  - **Messaging fatigue:** replying slower than your own usual across WhatsApp chats.
- **People from messages**: people you text eagerly or avoid show up as chargers or drainers,
  and change predictions for plans with them, even before any event with them is logged.
- **Recharging activities** (walk, nature, reading, meditation, hobby, music, gaming, nap,
  alone) have a negative cost by default. Your ratings can flip them. Autopilot blocks are
  named after how you said you recharge in the quiz ("Recharge: a walk outside").
- **Briefings and rebalancing**: there's a morning briefing at 08:00 (read aloud if the app is
  open), and a 21:00 heads-up if tomorrow is red. When a day is overbooked, the app suggests
  moving your heaviest optional plan to a lighter day, with a one-tap **Do it**. By voice: "brief me",
  "fix my week", "move dinner with Ana to Saturday". Meetings with other invitees are never
  moved on your side.
- **Fix my week** (`server/src/assistant/fixWeek.ts`) re-simulates the whole week for every
  option. It shortens, moves or cancels optional plans, and picks the gentlest set that gets red
  days above 40%. Each option shows its impact day by day, including the carry-over to later
  days. Mandatory plans and routines are never touched. Meetings with other invitees appear as
  advice only. Nothing is applied without a yes. A cancelled plan is *parked*, not deleted.
  It runs every 2h by itself and is offered as a notification ("Review changes").
- **Tap a forecast day** to see why it ends where it does: starting battery, each drain and
  recharge with its explanation, recovery from free time, and willingness. By voice: "why is
  Thursday red".
- **Daily check-in** at 08:00 ("How's your energy?"). Feeling low offers to lighten today and
  tomorrow. Feeling good offers to bring a parked plan back on a day that can take it.
- **Wellness data**: sleep, steps, resting heart rate, HRV and phone screen time (including
  phone use before bed). Send them from Health Auto Export, Shortcuts, Tasker and similar to
  `POST /api/wellbeing/import?token=…`, or type them on the Week tab. Settings shows the
  exact URL. Other devices on the network can reach only that endpoint, and only with the token.
- **Routines** are never asked about in the Log. Deleting one occurrence ("no uni Monday")
  keeps it deleted. Deleting a routine removes all its unrated occurrences. The Log's queue
  has Rate / Skip / Skip all.
- **WhatsApp extension**: `node extension/test/run-tests.cjs` tests the signal maths offline.
  On real WhatsApp Web, the popup's **Live check** box shows what was detected (chat name,
  in/out counts, unreadable timestamps), and **Sync now** pushes immediately.

## Setup

```bash
# 1. Backend
cd server
npm install
cp .env.example .env         # optional: add ElevenLabs/LLM keys here
npm run seed                 # populates SQLite with ~15 past events + 8 upcoming ones
npm run dev                  # http://localhost:4000

# 2. Frontend (separate terminal)
cd client
npm install
npm run dev                  # http://localhost:5173 — proxies /api to :4000
```

Open `http://localhost:5173`. The Week tab should immediately show a battery gauge, a
7-day forecast, and this week's events with predicted costs — no setup required beyond
`npm run seed`.

### Optional: Google sign-in + Calendar sync

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an
   OAuth 2.0 Client ID (type: **Web application**), enable the **Google Calendar API** for
   the project, and add this exact redirect URI:
   `http://localhost:4000/api/calendar/google/callback`
2. Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `server/.env`, restart `npm run dev`.
3. Reload the app — it now shows a **"Sign in with Google"** screen. Sign in, grant
   read-only calendar access, and you're in; a 15-minute cron keeps it synced after that
   ("Sync now" in the sidebar forces an immediate pull).
4. Calendar events never overwrite a rating you've already given — sync only touches
   time/title/attendees, never your ratings.

Without these env vars set, there's nothing to gate behind, so the app just runs
unauthenticated against seeded/manual data — handy for local development.

### Optional: voice check-ins (ElevenLabs)

```bash
cd server
# put ELEVENLABS_API_KEY in .env, then:
npm run create-agent         # creates the check-in agent once, prints ELEVENLABS_AGENT_ID
# paste that id into .env, restart `npm run dev`
```

The Week tab's "Check in by voice" button only appears once both env vars are set
(`/api/voice/status` reports it); otherwise the app quietly falls back to manual rating.

### The Downtime Chrome extension (Google Calendar + WhatsApp)

One extension (`extension/`), loaded once via `chrome://extensions` → Developer mode →
**Load unpacked**:

- **Google Calendar** (calendar.google.com): a floating Downtime panel with your battery,
  7-day bars (tap one for why), **Fix my week** (each change shows its impact, tap twice to
  apply), and a command box with a mic ("add dinner with Ana Friday at 7"; it reads the plan
  back, and you answer Yes/No). When you create, move or delete an event, it syncs within
  seconds, so the autopilot adds or moves recharge buffers right away. Events get a small
  "−45%" badge with the predicted drain.
- **WhatsApp Web**: builds a profile of each person from 1:1 chats (groups are skipped).
  Only numbers leave the browser: who starts chats, both reply speeds, and the share of
  their messages that are tense, warm or asks. That gives traits (stressful, demanding,
  warm, energizing...). Traits change predicted costs, and stressful or demanding people
  always get recharge time after plans with them. People → tap a name to see the profile
  and switch traits on or off.
- **Popup**: the same panel plus WhatsApp status, Sync now and demo data.

**Invite reply helper** (WhatsApp, on by default, switch in the popup): when the open chat
ends with an unanswered "wanna hang Friday at 7?" that lands on recharge time or a drained day,
a card drafts a kind reply with a better time. **Put reply in chat** types it into the message
box; you send it with Enter (nothing is ever sent for you). **Go anyway** adds the plan and the
autopilot moves the recharge time. Only that one message goes to the local server; it isn't stored.

**Body signals**: Week → battery card → tap the row of icons. Sleep, steps, resting heart rate /
HRV, medication doses, cycle day and screen time each change where you start the day, how much
plans drain you (e.g. "plans cost 20% more today"), and willingness for more plans. The cycle is
projected over the week. Try **Demo: rough / normal / great** to see it, or ✕ to remove the demo data.

**Less clicking**: Settings → Autopilot → "Fix overbooked days for me" (on by default) moves or
shortens your own social plans when a day goes red, with an **Undo** (undone plans are never
touched again). It never cancels, and never touches work, uni, classes, appointments or anything
added in the last hour. With body data, the 08:00 check-in happens by itself.

**Siri**: Settings → Siri shows a Shortcut recipe and your personal URL
(`/api/voice/siri?token=…`, reachable from your phone on the same Wi-Fi).

### Optional: WhatsApp signal extension (details)

1. Chrome → `chrome://extensions` → enable Developer Mode → **Load unpacked** → select the
   `extension/` folder.
2. Open `web.whatsapp.com`, log in, open a chat. The extension reads it passively in the
   background (no button to click) and syncs stats every ~20 seconds.
3. Click the extension icon to see which chats it has picked up, or to check backend
   connectivity.
4. **If WhatsApp's DOM has changed and scraping doesn't pick anything up**, the popup's
   "Load demo data" button pushes three canned contacts through the exact same pipeline —
   use this as the live-demo fallback so judging never depends on a live WhatsApp session.

## Demo script (~3 minutes)

1. **Week tab** — "Here's my week: battery's at X%, Thursday's a red day because of the
   team offsite, and it already proposed a 2-hour recharge block after it."
2. **Log an event** — tap "Log it" on a past event, rate it, show the battery/forecast
   update live. Then tap "+ Add event" to show an unplanned one going through the same
   pipeline without ever touching a calendar.
3. **Voice check-in** (if ElevenLabs is configured) — tap "Check in by voice," have a 10-second
   spoken exchange, show the rating sheet pre-filled from the transcript.
4. **People tab** — chargers vs. drainers, the fun-but-draining quadrant, and (if the
   extension ran) a "From your messages" card with a personality read pulled straight from
   WhatsApp signal, with no event ever logged for that person.
5. **Log tab** — unrated queue (proof the cron scheduler is really finding ended events),
   cost-by-activity-type stats.

If Wi-Fi or any external service is down: the seeded SQLite data, mock LLM labeler, and the
extension's demo-data button mean every screen above still works offline.
