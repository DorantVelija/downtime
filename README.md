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

### Optional: WhatsApp signal extension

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
