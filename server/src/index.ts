import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { eventsRouter } from './routes/events.js';
import { ratingsRouter } from './routes/ratings.js';
import { peopleRouter } from './routes/people.js';
import { predictionsRouter } from './routes/predictions.js';
import { messageStatsRouter } from './routes/messageStats.js';
import { recoveryRouter } from './routes/recovery.js';
import { voiceRouter } from './routes/voice.js';
import { calendarRouter } from './routes/calendar.js';
import { preferencesRouter } from './routes/preferences.js';
import { routinesRouter } from './routes/routines.js';
import { startPostEventPromptScheduler } from './scheduler/postEventPrompts.js';
import { startCalendarSyncScheduler } from './scheduler/calendarSync.js';
import { startRoutineMaterializationScheduler } from './scheduler/routineMaterialization.js';
import './db/client.js'; // ensures schema is applied before anything queries it

const app = express();
app.use(cors()); // the Chrome extension calls this from web.whatsapp.com's origin
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use('/api/events', eventsRouter);
app.use('/api/events', ratingsRouter); // nests /:id/rating and /:id/voice-checkin under events
app.use('/api/people', peopleRouter);
app.use('/api/predictions', predictionsRouter);
app.use('/api/message-stats', messageStatsRouter);
app.use('/api', recoveryRouter);
app.use('/api/voice', voiceRouter);
app.use('/api/calendar', calendarRouter);
app.use('/api/preferences', preferencesRouter);
app.use('/api/routines', routinesRouter);

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`[server] listening on http://localhost:${port}`);
  startPostEventPromptScheduler();
  startCalendarSyncScheduler();
  startRoutineMaterializationScheduler();
});
