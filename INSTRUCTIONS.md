# Social Battery Calendar — Product Spec

Dec 4, 2026 · @Dorant

## Concept and core loop

Social Battery Calendar predicts how much energy each upcoming event will cost you and protects recovery time before you overbook. It learns from two sources: what you tell it after events, and how you actually behave in your messages.

The loop runs every day:

1. **Sync**: pull this week's events from your calendar.
2. **Predict**: estimate the battery cost of each event from its type, length, group size and the people attending.
3. **Protect**: warn about overloaded days and suggest recovery blocks.
4. **Check in**: when an event ends, prompt a quick rating (tap, text or voice).
5. **Learn**: update the cost of that activity type and of each person who was there.
6. **Listen passively**: messaging patterns adjust each person's score between events.

One design change from the original idea: rate **two things**, not one. Stars measure how much you enjoyed it; a battery slider measures how much it drained you. A wedding can be 5 stars and still cost 80% of your battery. Mixing the two hides the most useful insight: people who are fun but exhausting.

## Dashboard

The home screen answers one question: how much energy do I have this week, and where will it go? It has three tabs: **Week**, **People** and **Log**.

**Week tab**

- **Battery now**: a phone-style gauge (0–100%), estimated from recent events minus recovery time since then.
- **7-day forecast strip**: one column per day showing predicted end-of-day battery. Red days are overbooked.
- **Event cards**: each upcoming meeting or event shows its predicted cost, e.g. "Dinner with Ana and Marko: 70% chance you finish drained (2 bars or less)". The confidence is shown too; it stays low until there are about 5 logs for that type or person.
- **Suggested recovery**: "Block 2 hours after Thursday's team offsite", with one tap to add it to your calendar.
- **Mood outlook**: likely mood for the week (Energized / Steady / Tired / Depleted), with the main reason given.

**People tab**

- **Chargers and drainers**: ranked lists of the people who add or cost energy, split into Work and Private.
- **Per-person card**: average battery cost, enjoyment, how often you see them, and messaging signals such as reply speed and initiation ratio.
- **Fun but draining**: high enjoyment and high cost. Worth seeing, just not twice in one week.

**Log tab**

- Recent rated events, unrated events waiting for a rating, and a voice-journal history.
- **Statistics**: cost by activity type, by day of week, by group size and by time of day; the trend over 30 and 90 days.

## Log an event

Logging should take under 20 seconds, like rating an Uber ride. If it takes longer, people stop doing it and the model starves. Calendar events arrive pre-filled; you can also add unplanned ones.

1. **Prompt**: 15 minutes after a calendar event ends, n8n sends a push, Telegram or email nudge: "How was Lunch with Elena?". An unanswered prompt moves to the Unrated queue.
2. **Rate**: 1–5 stars for enjoyment, plus a battery slider for drain (−50% to +30%, because some events recharge you).
3. **Quick tags** (optional chips, like Uber's "great conversation"): Loud venue, Small talk, Deep talk, Ran late, Had to perform, Felt heard, Obligation, Alcohol.
4. **Describe**: one line of text or a voice note. An LLM extracts labels: activity type (dinner, meeting, party, call, date, family), setting, group size, whether it was work or private, the emotional tone, and any people mentioned by name.
5. **People**: tag who was there. Calendar attendees come pre-selected, and names from the description are suggested. For each person you can optionally flag "this person was the drain" or "this person was the highlight".
6. **Recovery check (next morning, optional)**: "How recovered do you feel?" This captures delayed drain, which is common after big social events.

Why step 5's flag matters: without it, the model must work out from averages who drains you, which takes many events. One tap per event speeds this up a lot.

## Messaging signals

Your messaging behaviour is a free, continuous signal of who you want to talk to. Each signal is measured against **your own baseline**, not an absolute number. A 2-hour reply means something different from someone who always takes 3 hours than from someone who usually replies in 5 minutes.

| Signal | How it is measured | What it suggests |
| --- | --- | --- |
| Reply speed | Your median reply time to this person vs your overall median, ignoring sleeping hours | Faster than usual = you want to engage |
| Initiation ratio | Share of conversations you start | You start most = you value them; they always start = possible obligation |
| Message length ratio | Your average length / their average length | Much shorter than theirs = low effort or reluctance |
| Dryness | Share of one-word or filler replies ("ok", "k", "sure", "lol") | High = disengaged |
| Enthusiasm | Exclamation marks, emoji, questions you ask back, voice notes sent | High = energized |
| Formality | Greetings, sign-offs, full sentences, "Dear/Regards", polite forms | High = work or a distant relationship |
| Ghosting | Messages left unanswered for more than 3× your usual reply time, or left on read | A strong drain or avoidance signal |
| Conversation closing | How quickly you wrap up threads ("gotta go", "talk later") | Fast exits = draining |
| Tone trend | Sentiment of your messages to them over 30 days | Cooling or warming relationship |

**Work vs private** is classified from several clues together: the source (Slack, Teams or a work email domain counts as work), time of day, formality, calendar overlap with work meetings, and the LLM's reading of the topic. You can always correct it, and the correction is remembered for that person.

**Fast does not always mean "I like them"**. You may reply instantly to your manager out of anxiety, or to a parent out of duty. So the model combines signals: fast + long + enthusiastic = **wanted**; fast + short + formal = **obligation**; slow + dry = **avoidance**. Each person gets a label you can confirm or reject.

**Where the messages come from (check current platform rules before building):**

| Source | Access route | Notes |
| --- | --- | --- |
| Gmail / Outlook | Official APIs; n8n has nodes for both | Easiest. Good for work signals |
| Slack / Teams | Official APIs with a user token | Work only |
| Telegram | Personal account API (e.g. Telethon) on a small Replit service | Works for personal chats |
| WhatsApp | Manual "Export chat" .txt file uploaded to the app | No official API for reading personal chats |
| iMessage | Optional Mac helper that reads the local message database | Mac only; advanced |
| Instagram / Messenger | Generally not available for personal accounts | Skip for the MVP |

Only **metadata and computed scores** are stored: timestamps, lengths and labels. The raw message text is processed and then thrown away (see Privacy).

## Prediction model

Start with a simple additive model that works from day one and gets sharper with data. Do not start with machine learning: with fewer than about 50 logged events, a transparent formula beats a black box, and users can see why a prediction was made.

**Event cost**

```latex
\text{cost} = \text{base}_{\text{type}} \times \text{duration factor} + \sum_{p \in \text{people}} w_p + \text{context}
```

- **base(type)**: the average drain for that activity type (dinner, meeting, party…). It starts from onboarding answers and is replaced by your own averages.
- **w(p)**: each person's effect. It is estimated from the events they attended compared with similar events without them, then pulled towards zero when there are few logs (shrinkage), so one bad dinner does not brand someone a drainer.
- **Messaging adjustment**: each person's w is nudged by their messaging score (wanted / obligation / avoidance), weighted at about 20% at first.
- **context**: group size, a loud venue, a late finish, being the host, back-to-back events, and how depleted you already are.

**Battery over time**

The battery is a running level: it falls by each event's cost and refills at your personal recovery rate per hour alone, learned from morning check-ins. That gives the 7-day forecast curve and the "battery now" gauge.

**Probability of the outcome**

Run the forecast with each person's uncertainty included and report the share of runs in which you end up drained, e.g. "70% chance of 2 bars or less". Show **Low confidence** until there are about 5 data points.

**Later (100+ events)**: switch to a gradient-boosted model or a Bayesian regression trained per user, keeping the formula as a readable explanation.

## New features

These go beyond the original idea, grouped by what they do for the user.

**Protect your time**

- **Booking guard**: when a calendar invite arrives, n8n checks the forecast and replies privately with "Fine", "Tight: you're at 25% that day" or "Suggest another day", along with the 2 best alternative days.
- **Auto recovery blocks**: after any event predicted above 40% cost, a "Recharge" block is added (with your approval) or proposed.
- **Decline drafts**: a polite, ready-to-send decline or reschedule message written in your tone, which you approve before it is sent.
- **Weekly budget**: set a social budget (e.g. 250% per week). The dashboard shows how much is spent and how much is left, like a spending app.

**Voice (ElevenLabs)**

- **Voice check-in**: after an event, talk for 20 seconds instead of typing. It is transcribed, then the LLM extracts the rating, tags and people.
- **Morning briefing**: a 30-second spoken summary: "Battery 75%. Heavy Thursday: two meetings and a birthday. I'd move the gym catch-up."
- **Sunday reflection**: an optional short voice conversation with an agent that asks 3 questions about the week and logs anything you missed.

**Understand yourself**

- **Fun but draining quadrant**: people and activities plotted on enjoyment × cost.
- **Delayed drain detection**: notices when you feel fine on the night but flat the next day (common after parties).
- **Pattern insights**: "Groups above 6 cost you 2× more", "Mondays after social weekends are your lowest days", "Calls cost less than video".
- **Context factors (optional)**: sleep hours, workload, illness and cycle tracking as inputs, because the same dinner feels different after 5 hours of sleep.

**Relationships**

- **Social debt list**: people you are ghosting who are actually chargers, with a low-effort way back ("send a voice note or a meme").
- **Fading chargers**: alerts when you have not seen someone who energizes you for N weeks.
- **Battery status sharing**: an optional status for close friends ("Low battery: texts only this week"), so declining needs no explanation.

**Onboarding**

- A 2-minute quiz (introversion level, favourite and least favourite activity types, recovery style) creates starting values so predictions are not empty on day one.
- Import the last 30 days of calendar events and rate them quickly in a swipe interface to warm up the model.

## Architecture

Replit runs the app and the database, n8n does all the scheduled and integration work, and ElevenLabs handles voice. Keep the scoring logic in one place, the Replit backend, so n8n workflows only move data and call endpoints.

&#91;embedded content: system architecture · 4 sources, n8n, Replit, ElevenLabs\]

Only statistics reach the database: n8n throws away message text after scoring it.

| Part | Runs on | Responsibilities |
| --- | --- | --- |
| Web app (PWA, installable on a phone) | Replit Core: React + Vite front end | Dashboard, log flow, people pages, settings |
| API + scoring engine | Replit: Node/Express or Python FastAPI | Predictions, battery simulation, person scores, REST endpoints for n8n |
| Database | Replit's built-in PostgreSQL | Events, people, ratings, message statistics |
| Calendar sync | n8n: Google Calendar / Outlook trigger every 15 min | Upserts events and attendees through the API |
| Post-event prompts | n8n: schedule trigger | Finds events that just ended, sends a push / Telegram / email nudge |
| Message ingestion | n8n: Gmail, Outlook, Slack nodes; webhook for the Telegram service and WhatsApp uploads | Computes metadata per thread, sends only statistics to the API |
| AI labelling | n8n AI nodes or direct API calls | Turns event descriptions and message batches into labels, tone and formality scores |
| Voice | ElevenLabs: text-to-speech, speech-to-text, conversational agent | Morning briefing, voice check-ins, Sunday reflection |
| Weekly digest | n8n: Sunday cron | Builds the summary, generates the audio, sends it |

**Gaps in the current stack:**

- **An LLM API key** (OpenAI, Anthropic, or similar) is needed for labelling. It is not in your list. At this scale it should cost a few dollars a month. Check whether your Replit plan includes AI integrations that apps can call.
- **Push notifications**: a PWA can do web push. A Telegram bot is a free and reliable alternative for the MVP.
- **ElevenLabs Creator quotas**: check how many characters and agent minutes your plan includes. A daily 30-second briefing for one user uses very little, but a multi-user product will need a higher tier.

## Data model

Ten tables cover the MVP and the messaging features. The key design choice is `person_identities`: one real person can have a calendar email, a Slack ID, a Telegram handle and a WhatsApp number, and every signal must land on the same person.

| Table | Key fields |
| --- | --- |
| users | id, name, timezone, recovery\_rate, weekly\_budget, onboarding\_answers |
| people | id, user\_id, display\_name, relationship (work / private / family), confirmed\_label (wanted / obligation / avoidance) |
| person\_identities | person\_id, source (gcal, gmail, slack, telegram, whatsapp), handle |
| events | id, user\_id, calendar\_id, title, start, end, location, activity\_type, group\_size, is\_work, source (calendar / manual) |
| event\_people | event\_id, person\_id, flag (drain / highlight / none) |
| ratings | event\_id, stars (1–5), battery\_delta (−50 to +30), tags\[\], description, voice\_url, next\_day\_recovery |
| message\_stats | person\_id, date, source, msgs\_in, msgs\_out, median\_reply\_min, initiated, avg\_len\_ratio, dry\_ratio, enthusiasm, formality, sentiment, unanswered |
| person\_scores | person\_id, w\_cost, w\_enjoy, msg\_score, confidence, updated\_at |
| predictions | event\_id, predicted\_cost, p\_drained, confidence, explanation, created\_at |
| recovery\_blocks | id, user\_id, after\_event\_id, start, end, status (proposed / accepted / declined) |

## Privacy and ethics

The app scores real people who never agreed to be scored, so privacy is the biggest product risk and the biggest trust feature. If you launch to users in the EU or in North Macedonia, data-protection law (GDPR and its local equivalents) applies; get legal advice before a public launch.

- **Text is never stored**: message content is processed in memory to compute statistics and then discarded. Only numbers and labels are kept.
- **Scores stay private**: no person is ever notified, and scores are never shown outside the user's own account. "Battery status sharing" shares only the user's own level, never anyone's score.
- **Gentle wording**: say "costs you more energy", not "toxic" or "draining person". A high cost often reflects the situation (work pressure, a big group), not the person.
- **Opt-in per source**: each integration is switched on separately and can be wiped with one button.
- **Encryption**: OAuth tokens and Telegram sessions are kept in Replit Secrets or an encrypted column, never in code.
- **Wellbeing guardrail**: if the forecast is low for weeks and the user withdraws from everyone, including chargers, show a soft check-in rather than advice to cancel even more plans. The app should support recovery, not isolation.

## Build roadmap

Ship the manual loop first. Messaging analysis is the most impressive part but also the hardest and riskiest, so it comes after the core is useful by itself.

1. **Phase 1, MVP (about 2–3 weeks)**: Replit app with login, Google Calendar sync through n8n, the log flow (stars, battery slider, tags, people), the dashboard with simple averages, and Telegram post-event prompts.
   - Gate: you log at least 80% of your events for 2 weeks.
2. **Phase 2, Predictions (about 2 weeks)**: the cost formula, battery simulation, 7-day forecast, outcome probabilities, recovery-block suggestions, and LLM labelling of descriptions.
   - Gate: predictions land within one battery bar of your rating on most events.
3. **Phase 3, Voice (about 1 week)**: ElevenLabs voice check-ins, morning briefing and Sunday reflection.
4. **Phase 4, Messaging signals (about 3 weeks)**: Gmail and Slack first (official APIs), then WhatsApp export upload, then the Telegram service. Person labels: wanted, obligation, avoidance.
5. **Phase 5, Smart features**: booking guard, decline drafts, weekly budget, social debt list, insights, and a per-user ML model once there is enough data.

**Open questions**

- Is this for you alone or a public product? That decides how much of the privacy section must be built before launch.
- Which calendar and messaging apps do you actually use most? Phase 4's order should follow that.
