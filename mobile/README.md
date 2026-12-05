# Downtime on your phone

The whole web app on your phone, with the same screens and behaviour:

- **Week**: battery ring, check-in faces, body signals (tap to see and enter them), 7-day forecast
  (tap a day for why), Fix my week, Autopilot, parked plans, and the timeline with plans and
  recharge blocks (−/+ 30 min, remove). Add a plan by typing or by voice.
- **People**: filters, search, and profiles with traits you can switch, chat stats and upcoming plans.
- **Log**: plans to rate (Rate / Skip / Skip all), drain by activity, and the last 30 days
  (press and hold one to delete it).
- **Settings**: Autopilot, Body & health (gender, cycle tracking, demo data), phone notifications,
  Siri, Health & screen time, preferences, routines, and the connection.
- **Assistant** (round button, on every tab): talk or type. It's the same brain as the web mic and Siri,
  and it speaks the replies in an ElevenLabs voice (the phone's own voice if the server has no key).
- **Notifications**: "How was dinner?" 15 minutes after each plan, an 08:00 check-in, in-app cards
  for what Downtime did (Undo, invite reply drafts with Copy / Send…, Rate), and on Android a
  quiet live battery notification.
- New accounts get the same sign-up questions, including gender and cycle tracking.

It talks only to the Downtime server on your computer, over your Wi-Fi, with the token from
Settings → Phone app.

## Run it on your phone (no Apple developer account needed)

1. Install **Expo Go** (App Store / Play Store).
2. Start the server as usual (`cd server && npm run dev`).
3. Here: `npm install` (first time only), then `npm start`.
4. Scan the QR code in the terminal: iPhone → Camera app; Android → Expo Go's scanner.
5. Phone on the same Wi-Fi. The app finds the server by itself. If it doesn't, scan the pairing
   code in the web app (Settings → Phone app).

If the phone can't load the app (some Wi-Fi networks block devices from reaching each other), run
`npm run start:tunnel`. The app still needs to reach the server on your Wi-Fi.

**The mic**: Expo Go has no speech recognition of its own. A short recording goes to your
server, which transcribes it with ElevenLabs speech-to-text using `ELEVENLABS_API_KEY` from
`server/.env`. The phone never sees the key, and nothing is stored. Without the key, use the
keyboard's 🎤 dictation instead; it works in every text field.

**Notifications** are scheduled on the phone whenever the app is open (Expo Go doesn't run in
the background), so open it once a day or after adding plans.

**Preview in a browser**: `npm run web`. Phone-only parts are skipped there: notifications,
camera and mic.

## A real installable app

- **Android APK** (free Expo account): `npm run apk` builds in the cloud and gives a download
  link / QR for the `.apk`. Install it, open it, then scan the pairing code.
- **iPhone**: installing outside Expo Go needs an Apple developer account. A Lock Screen Live
  Activity also needs a native widget, which Expo Go can't load. Expo Go covers everything else.

`npm run typecheck` checks the code.
