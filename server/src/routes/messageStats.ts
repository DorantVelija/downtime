import { Router } from 'express';
import { db } from '../db/client.js';
import { updateMessagingScore } from '../scoring/personScores.js';
import { buildPersonalityRead } from '../llm/labeler.js';

export const messageStatsRouter = Router();

interface SignalBody {
  handle: string; // whatsapp display name / phone, matched or created via person_identities
  displayName?: string;
  msgsIn: number;
  msgsOut: number;
  medianReplyMin: number;
  initiated: number;
  lengthRatio: number;
  dryRatio: number;
  enthusiasm: number;
  formality: number;
  replySpeedRatio: number; // vs your own baseline, computed client-side in the extension
}

function resolvePersonId(handle: string, displayName?: string): number {
  const identity = db
    .prepare("SELECT person_id FROM person_identities WHERE source = 'whatsapp' AND handle = ?")
    .get(handle) as { person_id: number } | undefined;
  if (identity) return identity.person_id;

  const result = db.prepare('INSERT INTO people (display_name) VALUES (?)').run(displayName ?? handle);
  const personId = Number(result.lastInsertRowid);
  db.prepare("INSERT INTO person_identities (person_id, source, handle) VALUES (?, 'whatsapp', ?)").run(
    personId,
    handle
  );
  return personId;
}

// POST /api/message-stats — called continuously by the WhatsApp extension's background observer
messageStatsRouter.post('/', (req, res) => {
  const body = req.body as SignalBody;
  const personId = resolvePersonId(body.handle, body.displayName);

  db.prepare(
    `INSERT INTO message_stats
      (person_id, date, source, msgs_in, msgs_out, median_reply_min, initiated, avg_len_ratio, dry_ratio, enthusiasm, formality)
     VALUES (?, date('now'), 'whatsapp', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    personId,
    body.msgsIn,
    body.msgsOut,
    body.medianReplyMin,
    body.initiated,
    body.lengthRatio,
    body.dryRatio,
    body.enthusiasm,
    body.formality
  );

  const msgScore = updateMessagingScore(personId, {
    replySpeedRatio: body.replySpeedRatio,
    initiationRatio: body.initiated,
    lengthRatio: body.lengthRatio,
    dryness: body.dryRatio,
    enthusiasm: body.enthusiasm,
  });

  res.status(201).json({ personId, msgScore });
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

  db.prepare('UPDATE person_scores SET personality_note = ? WHERE person_id = ?').run(read.blurb, personId);
  db.prepare('UPDATE people SET confirmed_label = COALESCE(confirmed_label, ?) WHERE id = ?').run(
    read.label,
    personId
  );

  res.json({ personId, label: read.label, blurb: read.blurb });
  // snippets/signals go out of scope here — nothing else references them, so nothing more to discard.
});
