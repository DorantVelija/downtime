import { Router } from 'express';
import { db } from '../db/client.js';
import { updateMessagingScore } from '../scoring/personScores.js';
import { buildPersonalityRead } from '../llm/labeler.js';
import { closestNameMatch } from '../util/fuzzyMatch.js';
import { refreshAutoTraits } from '../people/traits.js';

export const messageStatsRouter = Router();

interface SignalBody {
  handle: string; // whatsapp display name / phone, matched or created via person_identities
  displayName?: string;
  msgsIn: number;
  msgsOut: number;
  medianReplyMin: number | null;
  initiated: number;
  lengthRatio: number;
  dryRatio: number;
  enthusiasm: number;
  formality: number;
  replySpeedRatio: number; // vs your own baseline, computed client-side in the extension
  // Their side of the chat, as shares of their messages (never the text itself):
  theirStress?: number; // urgent/tense/negative markers
  theirWarmth?: number; // affection, "how are you", "miss you", laughter
  theirRequests?: number; // asks: "can you", "need you to", "?" with a request
  theirReplyMin?: number | null; // their median time to answer you
}

function resolvePersonId(handle: string, displayName?: string): number {
  const identity = db
    .prepare("SELECT person_id FROM person_identities WHERE source = 'whatsapp' AND handle = ?")
    .get(handle) as { person_id: number } | undefined;
  if (identity) return identity.person_id;

  // Same person as someone already in the app (from the calendar, voice or another chat)?
  // "Ana Petrova" on WhatsApp should link to "Ana", not make a second Ana.
  // Never a demo person (Settings → Presentation demo): they must never get a real chat.
  const people = db.prepare('SELECT id, display_name FROM people WHERE demo = 0').all() as { id: number; display_name: string }[];
  const name = (displayName ?? handle).trim();
  const firstName = name.split(/\s+/)[0];
  const match =
    people.find((p) => p.display_name.toLowerCase() === name.toLowerCase()) ??
    (firstName.length >= 3 ? people.filter((p) => p.display_name.toLowerCase().split(/\s+/)[0] === firstName.toLowerCase()) : []).find(
      (_p, _i, arr) => arr.length === 1
    ) ??
    (/^[+\d\s()-]+$/.test(name) ? undefined : closestNameMatch(name, people));
  if (match) {
    db.prepare("INSERT INTO person_identities (person_id, source, handle) VALUES (?, 'whatsapp', ?)").run(match.id, handle);
    return match.id;
  }

  const result = db.prepare('INSERT INTO people (display_name) VALUES (?)').run(displayName ?? handle);
  const personId = Number(result.lastInsertRowid);
  db.prepare("INSERT INTO person_identities (person_id, source, handle) VALUES (?, 'whatsapp', ?)").run(
    personId,
    handle
  );
  return personId;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// POST /api/message-stats — called continuously by the WhatsApp extension's background observer
messageStatsRouter.post('/', (req, res) => {
  const body = req.body as SignalBody;
  // A ratio of 0 (old extension builds, 0-minute gaps) or nonsense must not reach the
  // score, where it would count as "infinitely fast". Keep it in a sane 0.2x..5x band.
  const rawRatio = Number(body.replySpeedRatio);
  body.replySpeedRatio = Number.isFinite(rawRatio) && rawRatio > 0 ? Math.min(5, Math.max(0.2, rawRatio)) : 1;
  if (body.medianReplyMin === undefined) body.medianReplyMin = null;
  else if (body.medianReplyMin !== null && !(Number(body.medianReplyMin) > 0)) body.medianReplyMin = 0.5;
  const personId = resolvePersonId(body.handle, body.displayName);

  db.prepare(
    `INSERT INTO message_stats
      (person_id, date, source, msgs_in, msgs_out, median_reply_min, initiated, avg_len_ratio, dry_ratio, enthusiasm, formality, reply_speed_ratio,
       their_stress, their_warmth, their_requests, their_reply_min)
     VALUES (?, date('now'), 'whatsapp', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    personId,
    body.msgsIn,
    body.msgsOut,
    body.medianReplyMin,
    body.initiated,
    body.lengthRatio,
    body.dryRatio,
    body.enthusiasm,
    body.formality,
    Number.isFinite(body.replySpeedRatio) ? body.replySpeedRatio : null,
    num(body.theirStress),
    num(body.theirWarmth),
    num(body.theirRequests),
    num(body.theirReplyMin)
  );

  const msgScore = updateMessagingScore(personId, {
    replySpeedRatio: body.replySpeedRatio,
    initiationRatio: body.initiated,
    lengthRatio: body.lengthRatio,
    dryness: body.dryRatio,
    enthusiasm: body.enthusiasm,
  });

  const traits = refreshAutoTraits(personId);
  res.status(201).json({ personId, msgScore, traits: traits.map((t) => t.trait) });
});

// POST /api/message-stats/personality-read — snippets are used once, then discarded; only
// the resulting label + blurb are persisted, never the raw text.
messageStatsRouter.post('/personality-read', async (req, res) => {
  const { handle, displayName, snippets, signals } = req.body as {
    handle: string;
    displayName?: string;
    snippets: string[];
    signals: { replySpeedRatio: number; dryness: number; enthusiasm: number };
  };
  const personId = resolvePersonId(handle, displayName);

  const read = await buildPersonalityRead(snippets, signals);

  // Upsert: the read can arrive before any signal update has created the score row.
  db.prepare(
    `INSERT INTO person_scores (person_id, personality_note, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(person_id) DO UPDATE SET personality_note = excluded.personality_note, updated_at = excluded.updated_at`
  ).run(personId, read.blurb);
  db.prepare('UPDATE people SET confirmed_label = COALESCE(confirmed_label, ?) WHERE id = ?').run(
    read.label,
    personId
  );

  res.json({ personId, label: read.label, blurb: read.blurb });
  // snippets/signals go out of scope here — nothing else references them, so nothing more to discard.
});
