// Passive background reader for whichever WhatsApp Web chat is open. Selectors here are
// based on WhatsApp Web's long-standing (if unofficial) DOM anchors: `data-pre-plain-text`
// on each message, `message-in`/`message-out` ancestor classes, and the `data-id` of each
// message row ("true_..." = sent by you). These can change if WhatsApp ships a redesign;
// everything is wrapped defensively, the popup shows a live "what did I detect" readout
// for testing, and its "Load demo data" button is the guaranteed fallback for a demo.

const FLUSH_INTERVAL_MS = 20_000;
const PERSONALITY_READ_THRESHOLD = 10; // out-messages collected before asking for a read
const CONVERSATION_GAP_MS = 3 * 60 * 60 * 1000; // 3h gap = a new conversation "start"
const MAX_REPLY_GAP_MS = 12 * 3_600_000; // longer than this isn't a "reply", it's a new conversation
const FILLER_WORDS = new Set(['ok', 'okay', 'k', 'kk', 'sure', 'lol', 'lmao', 'yeah', 'yep', 'nah', 'np', 'cool']);

/** chat name -> { messages: [{direction, ts, text, key}], outSnippets: string[], lastFlushedCount, personalityRequested } */
const sessionByChat = new Map();

// ---------------------------------------------------------------------------------------
// Pure helpers (also exercised by extension/test/run-tests.cjs)
// ---------------------------------------------------------------------------------------

/** True if dates like 3/4/2026 mean March 4 (US style) for this browser's language. */
function isMonthFirstLocale(lang) {
  return /^en-(US|PH|CA)$/i.test(lang || '') || /^(en)$/i.test(lang || '');
}

/** Parses WhatsApp's `data-pre-plain-text` prefix, e.g.
 *   "[10:32, 12/5/2026] Ana: "   "[10:32 PM, 12/5/2026] Ana: "
 *   "[14:05, 05.12.2026] Ana: "  "[14:05, 2026-12-05] Ana: "
 * Returns epoch ms, or null if it can't be read. `Date.parse` can't be used: it returns
 * NaN for these strings in Chrome, which used to make every reply gap 0. */
function parsePrePlainTimestamp(pre, lang) {
  const m = /^\[([^\]]+)\]/.exec(pre || '');
  if (!m) return null;
  const inside = m[1];
  const time = /(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([AaPp])?\.?\s?[Mm]?\.?/.exec(inside);
  const date = /(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})/.exec(inside);
  if (!time || !date) return null;

  const a = Number(date[1]);
  const b = Number(date[2]);
  const c = Number(date[3]);
  let year;
  let month;
  let day;
  if (date[1].length === 4) {
    year = a;
    month = b;
    day = c;
  } else {
    year = c < 100 ? 2000 + c : c;
    if (a > 12) {
      day = a;
      month = b;
    } else if (b > 12) {
      month = a;
      day = b;
    } else if (isMonthFirstLocale(lang)) {
      month = a;
      day = b;
    } else {
      day = a;
      month = b;
    }
  }

  let hour = Number(time[1]);
  const meridiem = time[3] ? time[3].toLowerCase() : null;
  if (meridiem === 'p' && hour < 12) hour += 12;
  if (meridiem === 'a' && hour === 12) hour = 0;

  const ts = new Date(year, month - 1, day, hour, Number(time[2])).getTime();
  return Number.isNaN(ts) ? null : ts;
}

function median(arr) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((x, y) => x - y);
  return sorted[Math.floor(sorted.length / 2)];
}

// WhatsApp times are to the minute, so a quick answer shows up as a 0-minute gap. Counted
// as half a minute: a real 0 made the reply-speed ratio 0 ("0x your usual"), which then
// multiplied everything after it by zero.
const MIN_GAP_MIN = 0.5;
const gapMinutes = (ms) => Math.max(MIN_GAP_MIN, ms / 60_000);

/** Minutes YOU took to answer them (their message -> your next message). */
function yourReplyGapsMin(msgs) {
  const gaps = [];
  for (let i = 1; i < msgs.length; i++) {
    const prev = msgs[i - 1];
    const cur = msgs[i];
    const gapMs = cur.ts - prev.ts;
    if (prev.direction === 'in' && cur.direction === 'out' && gapMs >= 0 && gapMs < MAX_REPLY_GAP_MS) {
      gaps.push(gapMinutes(gapMs));
    }
  }
  return gaps;
}

// Tone markers for THEIR messages. Rough on purpose: shares over many messages, not verdicts.
const STRESS_RE = /\b(asap|urgent|immediately|right now|why (didn'?t|haven'?t|aren'?t|won'?t) you|seriously|annoyed|angry|upset|disappointed|problem|deadline|stressed|worried|you never|you always|wtf|ugh|hurry)\b|!!|\?\?/i;
const WARMTH_RE = /\b(love|miss (you|u)|thank(s| you)|proud|how are you|how r u|hope you|hugs?|haha+|lol|<3|xoxo|can'?t wait)\b|😂|❤️|🥰|😊|🤗/i;
const REQUEST_RE = /\b(can you|could you|would you|need you|please|pls|send me|call me|are you free|do you have time|remind me|bring)\b/i;

/** Minutes THEY took to answer you (your message -> their next message). */
function theirReplyGapsMin(msgs) {
  const gaps = [];
  for (let i = 1; i < msgs.length; i++) {
    const prev = msgs[i - 1];
    const cur = msgs[i];
    const gapMs = cur.ts - prev.ts;
    if (prev.direction === 'out' && cur.direction === 'in' && gapMs >= 0 && gapMs < MAX_REPLY_GAP_MS) gaps.push(gapMinutes(gapMs));
  }
  return gaps;
}

/** "[10:32, 12/5/2026] Ana: " -> "Ana". Used to tell a group chat (several senders) apart. */
function senderOf(pre) {
  const m = /^\[[^\]]*\]\s*([^:]+):/.exec(pre || '');
  return m ? m[1].trim() : null;
}

/** Turns one chat's messages into the signals the backend expects. `baselineReplyMin` is
 * your typical reply time across all chats this session, so "fast" and "slow" are
 * relative to you, not an absolute number. */
function computeSignals(msgs, baselineReplyMin) {
  const out = msgs.filter((m) => m.direction === 'out');
  const inc = msgs.filter((m) => m.direction === 'in');
  if (out.length === 0 && inc.length === 0) return null;

  const starts = { in: 0, out: 0 };
  if (msgs.length) starts[msgs[0].direction] += 1;
  for (let i = 1; i < msgs.length; i++) {
    if (msgs[i].ts - msgs[i - 1].ts > CONVERSATION_GAP_MS) starts[msgs[i].direction] += 1;
  }

  const yourMedianReply = median(yourReplyGapsMin(msgs));
  const baseline = baselineReplyMin ?? yourMedianReply;
  const replySpeedRatio =
    yourMedianReply !== null && baseline !== null
      ? Math.min(5, Math.max(0.2, Math.max(MIN_GAP_MIN, yourMedianReply) / Math.max(MIN_GAP_MIN, baseline)))
      : 1;

  const totalStarts = starts.in + starts.out;
  const initiated = totalStarts > 0 ? starts.out / totalStarts : 0.5;

  const avgLen = (list) => (list.length ? list.reduce((s, m) => s + m.text.length, 0) / list.length : 0);
  const outAvgLen = avgLen(out);
  const inAvgLen = avgLen(inc);
  const lengthRatio = inAvgLen > 0 ? outAvgLen / inAvgLen : 1;

  const isFillerOnly = (text) => {
    const words = text.trim().toLowerCase().split(/\s+/);
    return words.length <= 2 && words.every((w) => FILLER_WORDS.has(w.replace(/[^a-z]/g, '')));
  };
  const dryRatio = out.length ? out.filter((m) => isFillerOnly(m.text)).length / out.length : 0;

  const enthusiasmHits = out.filter((m) => /[!?]|😂|❤️|🔥|😍|haha|lol/i.test(m.text)).length;
  const enthusiasm = out.length ? Math.min(1, enthusiasmHits / out.length) : 0;

  const formalHits = out.filter((m) => /dear|regards|sincerely|good (morning|afternoon|evening)/i.test(m.text)).length;
  const formality = out.length ? Math.min(1, formalHits / out.length) : 0;

  // Their side, as shares of their messages (the text itself never leaves the browser).
  const share = (list, re) => (list.length ? list.filter((m) => re.test(m.text)).length / list.length : 0);
  const theirStress = share(inc, STRESS_RE);
  const theirWarmth = share(inc, WARMTH_RE);
  const theirRequests = share(inc, REQUEST_RE);
  const theirReplyMin = median(theirReplyGapsMin(msgs));

  const round2 = (n) => Math.round(n * 100) / 100;
  return {
    theirStress: round2(theirStress),
    theirWarmth: round2(theirWarmth),
    theirRequests: round2(theirRequests),
    theirReplyMin: theirReplyMin === null ? null : Math.round(theirReplyMin),
    msgsIn: inc.length,
    msgsOut: out.length,
    medianReplyMin: yourMedianReply === null ? null : Math.round(yourMedianReply * 10) / 10,
    initiated: round2(initiated),
    lengthRatio: round2(lengthRatio),
    dryRatio: round2(dryRatio),
    enthusiasm: round2(enthusiasm),
    formality: round2(formality),
    replySpeedRatio: round2(replySpeedRatio),
  };
}

// ---------------------------------------------------------------------------------------
// DOM reading
// ---------------------------------------------------------------------------------------

// The header's second line ("last seen today at 15:20", "online", "typing…", or a
// group's member list) must never be taken for the name.
const STATUS_RE = /^(last seen|online|typing|recording|click here|tap here|zuletzt|en l[ií]nea|vu|visto)|\b(last seen|typing|online)\b|,\s/i;

function getOpenChatName(doc) {
  const looksLikeName = (t) => t && t.length <= 80 && !STATUS_RE.test(t);
  // 1. The highlighted chat in the left list: the most reliable place for the name.
  const selected = [
    '#pane-side [aria-selected="true"] span[title]',
    '[aria-selected="true"] span[dir="auto"][title]',
  ];
  for (const sel of selected) {
    const el = doc.querySelector(sel);
    const name = ((el && (el.getAttribute('title') || el.textContent)) || '').trim();
    if (looksLikeName(name)) return { name, selector: sel };
  }
  // 2. The conversation header, skipping the status line.
  const header = [
    '[data-testid="conversation-info-header-chat-title"]',
    '#main header span[title]',
    '[data-testid="conversation-info-header"] span[title]',
    '#main header span[dir="auto"]',
    '#main header ._ao3e',
  ];
  for (const sel of header) {
    const list = doc.querySelectorAll ? [...doc.querySelectorAll(sel)] : [doc.querySelector(sel)].filter(Boolean);
    for (const el of list) {
      const name = ((el.getAttribute && el.getAttribute('title')) || el.textContent || '').trim();
      if (looksLikeName(name)) return { name, selector: sel };
    }
  }
  return null;
}

const norm = (t) => (t || '').toLowerCase().replace(/[^\p{L}\p{N}+]/gu, '');

/** Who sent this message? WhatsApp keeps changing the markup, so several independent
 * signals, strongest first. ctx: { chatName, selfName } for the sender-name check. */
function directionOf(node, ctx = {}) {
  if (node.closest('.message-out')) return 'out';
  if (node.closest('.message-in')) return 'in';
  const row =
    node.closest('[role="row"]') || node.closest('[data-testid^="conv-msg-"]') || node.closest('[data-id]') || node;
  // Old ids: data-id="true_<chat>_<id>" when you sent it.
  const ownId = row.getAttribute && row.getAttribute('data-id');
  const idEl = ownId ? row : row.querySelector && row.querySelector('[data-id]');
  const id = ownId || (idEl && idEl.getAttribute('data-id'));
  if (id && /^true_/.test(id)) return 'out';
  if (id && /^false_/.test(id)) return 'in';
  // Delivery ticks / clock only appear on messages you sent.
  if (row.querySelector && row.querySelector('[data-icon*="check"], [data-icon="msg-time"], [data-icon*="dblcheck"], [aria-label*="Delivered"], [aria-label*="Read"], [aria-label*="Sent"]'))
    return 'out';
  // Sender name in "[10:32, 12/5/2026] Ana: ".
  const pre = node.getAttribute && node.getAttribute('data-pre-plain-text');
  const sender = senderOf(pre);
  if (sender) {
    if (ctx.selfName && norm(sender) === norm(ctx.selfName)) return 'out';
    if (ctx.chatName && (norm(sender) === norm(ctx.chatName) || norm(ctx.chatName).startsWith(norm(sender)) || norm(sender).startsWith(norm(ctx.chatName))))
      return 'in';
  }
  // Layout: your bubbles sit on the right half of the conversation.
  const main = node.ownerDocument && node.ownerDocument.querySelector && node.ownerDocument.querySelector('#main');
  if (main && node.getBoundingClientRect) {
    const r = node.getBoundingClientRect();
    const m = main.getBoundingClientRect();
    if (r.width > 0 && m.width > 0) {
      const center = (r.left + r.right) / 2;
      if (center > m.left + m.width * 0.55) return 'out';
      if (center < m.left + m.width * 0.45) return 'in';
    }
  }
  return null;
}

const TIME_RE = /^\s*(\d{1,2})[:.](\d{2})\s*([AaPp])?\.?\s?[Mm]?\.?\s*$/;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** A date divider in the chat ("TODAY", "YESTERDAY", "MONDAY", "12/5/2026") -> local midnight. */
function parseDividerDate(text, now, lang) {
  const t = (text || '').trim().toLowerCase();
  if (!t || t.length > 40) return null;
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  if (t === 'today') return day.getTime();
  if (t === 'yesterday') return day.getTime() - 86_400_000;
  const wd = WEEKDAYS.indexOf(t);
  if (wd >= 0) {
    const back = (day.getDay() - wd + 7) % 7 || 7;
    return day.getTime() - back * 86_400_000;
  }
  const ts = parsePrePlainTimestamp(`[00:00, ${t}]`, lang);
  return ts === null ? null : ts;
}

/** Fallback reader for WhatsApp versions without data-pre-plain-text: walks the message
 * rows (data-id="true_…"/"false_…"), takes the time label inside each row and the date from
 * the dividers above it. Text only stays in memory for the tone shares. */
function parseRows(doc, lang, now, ctx = {}) {
  const main = doc.querySelector('#main') || doc;
  const items = [...main.querySelectorAll('[role="row"], [data-id]')];
  const messages = [];
  const seen = new Set();
  let dayStart = null;
  let isGroup = false;
  for (const el of items) {
    const idEl = el.matches && el.matches('[data-id]') ? el : el.querySelector('[data-id]');
    const id = idEl && idEl.getAttribute('data-id');
    if (!id) {
      // Not a message: maybe a date divider.
      if (!idEl) {
        const d = parseDividerDate(el.textContent, now, lang);
        if (d !== null) dayStart = d;
      }
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    if (/@g\.us/.test(id)) isGroup = true;
    const direction = directionOf(idEl, ctx);
    if (!direction) continue;

    const textEl = idEl.querySelector('span.selectable-text, [data-testid="selectable-text"]');
    let text = ((textEl && textEl.textContent) || '').trim();
    let timeText = null;
    for (const sp of idEl.querySelectorAll('span, div[dir]')) {
      const st = (sp.textContent || '').trim();
      if (TIME_RE.test(st)) timeText = st;
      else if (!textEl && sp.getAttribute && sp.getAttribute('dir') && st.length > text.length) text = st;
    }
    text = text.replace(/\s*\d{1,2}[:.]\d{2}\s*([AaPp]\.?\s?[Mm]\.?)?\s*$/, '').trim();
    if (!text) continue; // media without caption, deleted message, etc.

    const preEl = idEl.querySelector('[data-pre-plain-text]');
    let ts = preEl ? parsePrePlainTimestamp(preEl.getAttribute('data-pre-plain-text'), lang) : null;
    if (ts === null && timeText) {
      const m = TIME_RE.exec(timeText);
      let hour = Number(m[1]);
      const mer = m[3] ? m[3].toLowerCase() : null;
      if (mer === 'p' && hour < 12) hour += 12;
      if (mer === 'a' && hour === 12) hour = 0;
      const base = new Date(dayStart ?? new Date(now).setHours(0, 0, 0, 0));
      base.setHours(hour, Number(m[2]), 0, 0);
      ts = base.getTime();
      if (dayStart === null && ts > now + 5 * 60_000) ts -= 86_400_000; // "23:50" seen at 00:10
    }
    messages.push({ direction, ts, text, key: id, sender: null });
  }
  return { messages, isGroup };
}

function parseMessages(doc, lang, now = Date.now(), ctx = {}) {
  const nodes = doc.querySelectorAll('div.copyable-text[data-pre-plain-text], [data-pre-plain-text]');
  const messages = [];
  const undecided = [];
  let unparsedTimestamps = 0;
  const seen = new Set();
  for (const node of nodes) {
    if (seen.has(node)) continue;
    seen.add(node);
    const pre = node.getAttribute('data-pre-plain-text') || '';
    const direction = directionOf(node, ctx);
    const textEl = node.querySelector('span.selectable-text, [data-testid="selectable-text"], span[dir="ltr"], span[dir="auto"]');
    const text = ((textEl && textEl.textContent) || node.textContent || '').trim();
    if (!text) continue;
    if (!direction) {
      if (senderOf(pre)) undecided.push({ pre, text });
      continue;
    }
    let ts = parsePrePlainTimestamp(pre, lang);
    if (ts === null) {
      unparsedTimestamps += 1;
      ts = Date.now();
    }
    messages.push({ direction, ts, text, key: `${direction}:${pre}:${text.slice(0, 30)}`, sender: senderOf(pre) });
  }
  // 1:1 chat with exactly two senders: whoever isn't them is you.
  if (undecided.length) {
    const allSenders = new Set([...messages.map((m) => m.sender), ...undecided.map((u) => senderOf(u.pre))].filter(Boolean));
    const theirNames = new Set(messages.filter((m) => m.direction === 'in' && m.sender).map((m) => m.sender));
    const yourNames = new Set(messages.filter((m) => m.direction === 'out' && m.sender).map((m) => m.sender));
    if (allSenders.size === 2 && (theirNames.size === 1 || yourNames.size === 1)) {
      for (const u of undecided) {
        const who = senderOf(u.pre);
        const direction = theirNames.size === 1 ? (theirNames.has(who) ? 'in' : 'out') : yourNames.has(who) ? 'out' : 'in';
        let ts = parsePrePlainTimestamp(u.pre, lang);
        if (ts === null) {
          unparsedTimestamps += 1;
          ts = Date.now();
        }
        messages.push({ direction, ts, text: u.text, key: `${direction}:${u.pre}:${u.text.slice(0, 30)}`, sender: who });
      }
      messages.sort((x, y) => x.ts - y.ts);
    }
  }
  if (messages.length === 0 && doc.querySelector('#main')) {
    const rows = parseRows(doc, lang, now, ctx);
    const missing = rows.messages.filter((m) => m.ts === null).length;
    for (const m of rows.messages) if (m.ts === null) m.ts = now;
    return { messages: rows.messages, unparsedTimestamps: missing, isGroup: rows.isGroup, mode: 'rows' };
  }
  const inSenders = new Set(messages.filter((m) => m.direction === 'in' && m.sender).map((m) => m.sender));
  const everyone = new Set([...messages.map((m) => m.sender), ...undecided.map((u) => senderOf(u.pre))].filter(Boolean));
  return { messages, unparsedTimestamps, isGroup: inSenders.size > 1 || everyone.size > 2, mode: 'pre-plain-text' };
}


// ---- invites ("wanna hang Friday at 7?") ----------------------------------------------
const INVITE_RE =
  /\b(hang ?out|hang|meet( ?up)?|grab (a )?(coffee|drinks?|food|lunch|dinner|bite)|coffee|drinks?|dinner|lunch|brunch|come over|come with|join (us|me)|party|wanna|want to|down (for|to)|let'?s (go|do|get|meet|hang)|are (you|u) free|(you|u) free|plans (tonight|tomorrow|this))\b/i;
const INVITE_NOT_RE = /\b(can'?t (make it|come)|rain ?check|next time|cancel)\b/i;
/** Phones type curly apostrophes ("let’s do Saturday"): read them as plain ones. */
const straightQuotes = (t) => String(t || '').replace(/[‘’‚‛`´]/g, "'");
const isInviteText = (t) => Boolean(t) && t.length <= 400 && INVITE_RE.test(straightQuotes(t)) && !INVITE_NOT_RE.test(straightQuotes(t));
/** A yes ("Sure!", "Yeah sounds good") to a time you suggested ("Could we do Saturday instead?"). */
const AGREE_RE = /\b(yes|yeah|yea|yep|yup|sure|ok|okay|sounds (good|great|perfect)|perfect|deal|great|works( for me)?|let'?s do|see you)\b/i;
const PROPOSAL_RE = /\b(could we do|can we do|how about|what about)\b/i;
const minuteOf = (ts) => Math.floor(ts / 60_000);

/** Every invite they sent since your last message (last 24 hours, at most 5), oldest first:
 * "wanna hang later today?", "like 9pm?", "or Sunday at 3?" are answered together. Only these
 * messages are ever sent to the local server. */
function findPendingInvites(msgs, now = Date.now()) {
  const found = [];
  const agreeing = [];
  let replyTo = null;
  for (let i = msgs.length - 1; i >= 0 && found.length + agreeing.length < 5; i--) {
    const m = msgs[i];
    if (m.direction === 'out') {
      replyTo = m.text || null; // you replied after these
      break;
    }
    if (now - m.ts > 24 * 3_600_000) break;
    if (isInviteText(m.text)) found.unshift({ text: m.text, ts: m.ts });
    else if (m.text && m.text.length <= 400 && AGREE_RE.test(straightQuotes(m.text))) agreeing.unshift({ text: m.text, ts: m.ts });
  }
  // Answering a time you suggested: their yes counts too, and the server gets your suggestion
  // (it puts the agreed plan in your calendar).
  if (replyTo && PROPOSAL_RE.test(straightQuotes(replyTo)) && found.length + agreeing.length > 0) {
    return [...found, ...agreeing].sort((a, b) => a.ts - b.ts).map((x) => ({ ...x, replyTo }));
  }
  return found;
}

/** The newest of them, or null. */
function findPendingInvite(msgs, now = Date.now()) {
  const all = findPendingInvites(msgs, now);
  return all.length ? all[all.length - 1] : null;
}

/** One message's identity: chat, minute and the start of its text. Several messages can
 * arrive in the same minute; the open chat and the chat-list preview give the same key. */
function inviteKey(chatName, m) {
  return `${chatName}|${minuteOf(m.ts)}|${(m.text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 24)}`;
}

/** Did you write anything in this chat since `ts` (same minute or later)? */
function youRepliedSince(msgs, ts) {
  // In chat order, not by the clock: WhatsApp times are per minute, so a reply you sent to an
  // earlier invite in the same minute must not count as answering this one.
  let at = -1;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.direction === 'in' && minuteOf(m.ts) >= minuteOf(ts) && isInviteText(m.text)) at = i; // the newest invite
  }
  if (at < 0) return msgs.some((m) => m.direction === 'out' && minuteOf(m.ts) > minuteOf(ts));
  return msgs.slice(at + 1).some((m) => m.direction === 'out');
}

/** A chat-list time: "19:42", "7:42 PM", "7.42 p.m." means today at that time. Anything
 * else ("Yesterday", a date) is older, and null. */
function parseListTime(text, now = Date.now()) {
  const m = /^(\d{1,2})[:.](\d{2})\s*(?:([AaPp])\.?\s?[Mm]\.?)?$/.exec((text || '').trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  if (m[3]) {
    const pm = /p/i.test(m[3]);
    if (h > 12) return null;
    h = h === 12 ? (pm ? 12 : 0) : pm ? h + 12 : h;
  }
  const d = new Date(now);
  d.setHours(h, min, 0, 0);
  return d.getTime() > now + 5 * 60_000 ? null : d.getTime();
}

const UNREAD_RE = /unread|palexuar|непрочит|ungelesen|non lu|no le[ií]d|não lid|non lett|ongelezen|okunmam/i;

/** The chat list on the left as plain data: name, last-message preview and its time, and
 * whether it's unread, a group, or your own message. Best effort: WhatsApp changes its markup,
 * and the open chat is always read in full anyway. */
function readChatList(doc, now = Date.now()) {
  const pane = doc.querySelector('#pane-side');
  if (!pane) return [];
  const rows = [];
  const seen = new Set();
  for (const row of pane.querySelectorAll('[role="listitem"], [role="row"]')) {
    const titled = [...row.querySelectorAll('span[title]')];
    const name = ((titled[0] && titled[0].getAttribute('title')) || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const leaves = [...row.querySelectorAll('span, div')]
      .filter((el) => !el.children || el.children.length === 0)
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean);
    const timeText = leaves.find((t) => parseListTime(t, now) !== null) || null;
    const fromTitle = titled.slice(1).map((el) => (el.getAttribute('title') || '').trim()).filter((t) => t && t !== name);
    const preview =
      fromTitle[fromTitle.length - 1] ||
      leaves.filter((t) => t !== name && t !== timeText && !/^\d{1,3}$/.test(t)).sort((a, b) => b.length - a.length)[0] ||
      '';
    const labels = [...row.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label') || '');
    rows.push({
      name,
      preview,
      ts: timeText ? parseListTime(timeText, now) : null,
      unread: labels.some((l) => /\d/.test(l) && UNREAD_RE.test(l)) || leaves.some((t) => /^\d{1,3}$/.test(t)),
      group: Boolean(row.querySelector('[data-icon*="group"], [data-icon*="community"]')) || leaves.includes(':'),
      outgoing: Boolean(row.querySelector('[data-icon*="check"], [data-icon*="msg-time"], [data-icon^="status-"]')),
    });
  }
  return rows;
}

/** Unread 1:1 chats whose newest message (from them, today) is an invite. */
function listInvites(rows, now = Date.now()) {
  return rows
    .filter((r) => r.unread && !r.group && !r.outgoing && r.ts !== null && now - r.ts < 12 * 3_600_000 && isInviteText(r.preview))
    .map((r) => ({ chatName: r.name, text: r.preview, ts: r.ts, key: inviteKey(r.name, { ts: r.ts, text: r.preview }) }));
}

/** Page structure only (counts and attribute names, never message text), to paste when
 * reading fails so the selectors can be fixed. */
function domSummary(doc) {
  const main = doc.querySelector('#main');
  const q = (sel, root = doc) => (root ? root.querySelectorAll(sel).length : 0);
  const ids = main ? [...main.querySelectorAll('[data-id]')].map((e) => e.getAttribute('data-id') || '') : [];
  const testids = main
    ? [...new Set([...main.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')))].slice(0, 20)
    : [];
  const times = main ? [...main.querySelectorAll('span')].filter((s) => TIME_RE.test((s.textContent || '').trim())).length : 0;
  return {
    hasMain: Boolean(main),
    dataIdRows: ids.length,
    dataIdShapes: [...new Set(ids.map((i) => i.replace(/[0-9A-F]{6,}/gi, '#').replace(/\d{6,}/g, '#').slice(0, 40)))].slice(0, 5),
    prePlainText: q('[data-pre-plain-text]'),
    messageIn: q('.message-in'),
    messageOut: q('.message-out'),
    roleRows: q('[role="row"]', main),
    selectableText: q('span.selectable-text', main),
    timeLabels: times,
    headerSpans: q('#main header span'),
    selectedChat: q('[aria-selected="true"]'),
    tickIcons: q('[data-icon*="check"], [data-icon="msg-time"]', main),
    dataIcons: main ? [...new Set([...main.querySelectorAll('[data-icon]')].map((e) => e.getAttribute('data-icon')))].slice(0, 20) : [],
    senders: [...new Set([...doc.querySelectorAll('[data-pre-plain-text]')].map((e) => senderOf(e.getAttribute('data-pre-plain-text'))))].length,
    testids,
  };
}

function mergeMessages(chatState, freshMessages) {
  const seen = new Set(chatState.messages.map((m) => m.key));
  for (const m of freshMessages) {
    if (!seen.has(m.key)) {
      chatState.messages.push(m);
      seen.add(m.key);
      if (m.direction === 'out') chatState.outSnippets.push(m.text);
    }
  }
  chatState.messages.sort((a, b) => a.ts - b.ts);
}

/** Your typical reply time across every chat read this session (recomputed, never
 * accumulated, so re-flushing a chat can't skew it). */
function sessionBaselineReplyMin() {
  const all = [];
  for (const state of sessionByChat.values()) all.push(...yourReplyGapsMin(state.messages));
  return median(all);
}

// ---------------------------------------------------------------------------------------
// Browser runtime (skipped when this file is loaded by the Node tests)
// ---------------------------------------------------------------------------------------

function startContentScript() {
  const lang = navigator.language;
  let selfName = null;
  chrome.storage.local.get('selfName', (d) => {
    selfName = d.selfName || null;
  });

  function reportDebug(info) {
    chrome.storage.local.set({ debug: { ...info, at: Date.now() } });
  }

  async function flushChat(chatName) {
    const state = sessionByChat.get(chatName);
    if (!state || state.messages.length === state.lastFlushedCount) return;

    const signals = computeSignals(state.messages, sessionBaselineReplyMin());
    if (!signals) return;
    state.lastFlushedCount = state.messages.length;

    chrome.runtime.sendMessage(
      { type: 'SIGNAL_UPDATE', payload: { handle: chatName, displayName: chatName, ...signals } },
      (res) => updatePopupState(chatName, signals, res)
    );

    if (state.outSnippets.length >= PERSONALITY_READ_THRESHOLD && !state.personalityRequested) {
      state.personalityRequested = true;
      const snippets = state.outSnippets.slice(-20);
      chrome.runtime.sendMessage(
        {
          type: 'PERSONALITY_READ',
          payload: {
            handle: chatName,
            displayName: chatName,
            snippets,
            signals: { replySpeedRatio: signals.replySpeedRatio, dryness: signals.dryRatio, enthusiasm: signals.enthusiasm },
          },
        },
        () => {
          // Raw text is used once for the read, then dropped from memory.
          state.outSnippets = [];
        }
      );
    }
  }

  function updatePopupState(chatName, signals, backendResult) {
    chrome.storage.local.get(['trackedChats'], (data) => {
      const tracked = data.trackedChats || {};
      tracked[chatName] = { signals, lastUpdate: Date.now(), backendOk: Boolean(backendResult && backendResult.ok) };
      chrome.storage.local.set({ trackedChats: tracked });
    });
  }

  function scan() {
    checkListInvites();
    const chat = getOpenChatName(document);
    if (!chat) {
      reportDebug({ chatName: null, note: 'No open chat found. Open a conversation (or WhatsApp changed its header markup).' });
      return;
    }
    if (!sessionByChat.has(chat.name)) {
      sessionByChat.set(chat.name, { messages: [], outSnippets: [], lastFlushedCount: 0, personalityRequested: false });
    }
    const parsed = parseMessages(document, lang, Date.now(), { chatName: chat.name, selfName });
    // Learn your own display name from messages we know you sent (ticks/position), so the
    // sender-name check works in every chat afterwards.
    const outSender = parsed.messages.find((m) => m.direction === 'out' && m.sender && norm(m.sender) !== norm(chat.name));
    if (outSender && outSender.sender !== selfName) {
      selfName = outSender.sender;
      chrome.storage.local.set({ selfName });
    }
    const { messages, unparsedTimestamps, isGroup } = parsed;
    const state = sessionByChat.get(chat.name);
    if (isGroup) {
      // Profiles are per person; a group would blend everyone together.
      sessionByChat.delete(chat.name);
      reportDebug({ chatName: chat.name, headerSelector: chat.selector, visibleMessages: messages.length, inCount: 0, outCount: 0, unparsedTimestamps: 0, totalCollected: 0, note: 'Group chat: skipped (profiles are built from 1:1 chats).' });
      return;
    }
    mergeMessages(state, messages);
    checkInvites(chat.name, state.messages);
    reportDebug({
      chatName: chat.name,
      headerSelector: chat.selector,
      visibleMessages: messages.length,
      inCount: messages.filter((m) => m.direction === 'in').length,
      outCount: messages.filter((m) => m.direction === 'out').length,
      unparsedTimestamps,
      totalCollected: state.messages.length,
      mode: parsed.mode,
      chatList: listStats,
      diagnostics: messages.length === 0 ? domSummary(document) : null,
      note:
        messages.length === 0
          ? 'Chat found but no messages read. Press "Copy diagnostics" in the popup and paste it to fix the reader.'
          : unparsedTimestamps > 0
            ? `${unparsedTimestamps} timestamps unreadable (sample: ${
                (document.querySelector('[data-pre-plain-text]') || { getAttribute: () => '' }).getAttribute('data-pre-plain-text')
              })`
            : 'OK',
    });
  }


  // ---- reply helper for invites -------------------------------------------------------
  // Someone asks to meet at a time Downtime protects (recharge time, or a day you're already
  // drained): a card with a kind reply. "Send" types it into their chat and sends it. In
  // "auto" mode it sends by itself after a countdown you can stop. Works for the open chat
  // and for unread chats in the list (from the preview), with a desktop notification when
  // WhatsApp isn't in front. Replies you send from the phone or web app go out from here too.
  const AUTO_SEND_SECONDS = 2; // short for live demos
  let inviteMode = 'ask'; // 'off' | 'ask' | 'auto'
  let handledInvites = [];
  chrome.storage.local.get(['inviteMode', 'inviteHelper', 'handledInvites'], (d) => {
    inviteMode = ['off', 'ask', 'auto'].includes(d.inviteMode) ? d.inviteMode : d.inviteHelper === false ? 'off' : 'ask';
    handledInvites = d.handledInvites || [];
  });
  chrome.storage.onChanged.addListener((c) => {
    if (!c.inviteMode) return;
    inviteMode = c.inviteMode.newValue || 'ask';
    if (inviteMode === 'off') for (const id of [...cards.keys()]) removeCard(id);
  });

  const checkedInvites = new Set(); // asked the server about these already (this page load)
  const cards = new Map(); // invite id -> card
  let lastUserInput = 0; // your own typing / clicking, to never pull you out of a chat
  document.addEventListener('keydown', (e) => e.isTrusted && (lastUserInput = Date.now()), true);
  document.addEventListener('mousedown', (e) => e.isTrusted && (lastUserInput = Date.now()), true);
  let lastTyping = 0; // keys only: an auto-reply waits just while you're typing in another chat
  document.addEventListener('keydown', (e) => e.isTrusted && (lastTyping = Date.now()), true);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // "Ana" for "Ana Petrova"; a phone-number chat ("+389 71…") keeps the whole number.
  const displayName = (name) => (/^[+\d]/.test(name) ? name : name.split(' ')[0]);
  const currentChat = () => (getOpenChatName(document) || {}).name || null;
  async function waitFor(fn, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      const v = fn();
      if (v) return v;
    }
    return null;
  }

  const apiCall = (path, method, body) =>
    new Promise((resolve) =>
      chrome.runtime.sendMessage({ type: 'API', path, method, body }, (r) => resolve(chrome.runtime.lastError || !r || !r.ok ? null : r.data))
    );
  const toBackground = (msg) => chrome.runtime.sendMessage(msg, () => void chrome.runtime.lastError);

  /** You sent, dismissed or added it: none of the messages this card answered come back. */
  function markHandled(card) {
    handledInvites = [...handledInvites.filter((k) => !card.keys.includes(k)), ...card.keys].slice(-300);
    chrome.storage.local.set({ handledInvites });
  }

  // -- typing and sending in WhatsApp --
  function composeBox() {
    return (
      document.querySelector('footer [contenteditable="true"]') ||
      document.querySelector('[data-testid="conversation-compose-box-input"]') ||
      document.querySelector('#main [contenteditable="true"][data-tab]')
    );
  }
  const boxText = () => ((composeBox() || {}).textContent || '').trim();

  function sendButton() {
    const icon = document.querySelector(
      '#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"], #main span[data-icon="send"], #main span[data-icon="wds-ic-send-filled"]'
    );
    return (icon && icon.closest('button, [role="button"]')) || document.querySelector('#main footer button[aria-label="Send"]');
  }

  function pressEnter(el) {
    const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', init));
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  }

  function clickLikeAUser(el) {
    const opts = { bubbles: true, cancelable: true, view: window };
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, opts) : new MouseEvent(t, opts));
    }
  }

  function chatInList(name) {
    const pane = document.querySelector('#pane-side');
    return pane ? [...pane.querySelectorAll('span[title]')].find((el) => el.getAttribute('title') === name) || null : null;
  }

  /** Opens a chat by its name: from the list, or through WhatsApp's search box. */
  async function openChat(name) {
    if (currentChat() === name) return true;
    let item = chatInList(name);
    const search = !item && document.querySelector('#side [contenteditable="true"], #side [role="textbox"]');
    if (search) {
      search.focus();
      document.execCommand('selectAll', false);
      document.execCommand('insertText', false, name);
      item = await waitFor(() => chatInList(name), 4000);
    }
    if (!item) return false;
    clickLikeAUser(item);
    const ok = Boolean(await waitFor(() => currentChat() === name, 5000));
    if (search) {
      search.focus();
      document.execCommand('selectAll', false);
      document.execCommand('delete', false);
    }
    return ok;
  }

  /** Types `text` into the chat with `chatName` and sends it, unless you've written to them
   * since `since` (then nothing is sent). One send at a time. */
  let sendChain = Promise.resolve();
  function sendReply(chatName, text, since) {
    const run = sendChain.then(() => sendReplyNow(chatName, text, since));
    sendChain = run.catch(() => undefined);
    return run;
  }

  async function sendReplyNow(chatName, text, since) {
    const first = displayName(chatName);
    if (!(await openChat(chatName))) {
      return { status: 'failed', message: `Couldn't find ${first}'s chat. Open it and press Send on the card.` };
    }
    await sleep(900); // let its messages render
    try {
      scan();
    } catch {
      /* the check below just has less to go on */
    }
    const state = sessionByChat.get(chatName);
    if (since && state && youRepliedSince(state.messages, since)) {
      return { status: 'skipped', message: `You already replied to ${first}, so nothing was sent.` };
    }
    const box = await waitFor(composeBox, 4000);
    if (!box) return { status: 'failed', message: "Couldn't find WhatsApp's message box." };
    if (boxText()) return { status: 'failed', message: `You have something typed to ${first} already, so I left it alone.` };
    box.focus();
    document.execCommand('insertText', false, text);
    await sleep(300);
    if (!boxText().includes(text.slice(0, 12).trim())) {
      navigator.clipboard.writeText(text).catch(() => undefined);
      return { status: 'failed', message: "Couldn't type into WhatsApp. If it's copied, paste it with Ctrl+V and press Enter." };
    }
    const button = sendButton();
    if (button) button.click();
    else pressEnter(composeBox() || box);
    if (await waitFor(() => !boxText(), 2500)) return { status: 'sent', message: `Sent to ${first}.` };
    pressEnter(composeBox() || box);
    if (await waitFor(() => !boxText(), 2000)) return { status: 'sent', message: `Sent to ${first}.` };
    return { status: 'typed', message: "It's in the message box but didn't go out: press Enter to send it." };
  }

  // -- the cards --
  let stackEl = null;
  function stack() {
    if (stackEl && stackEl.isConnected) return stackEl;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;right:24px;bottom:84px;z-index:2147483000;';
    document.documentElement.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .stack{display:flex;flex-direction:column;gap:10px;align-items:flex-end}
        .c{width:330px;background:#171717;color:#f5f5f5;border-radius:16px;padding:14px;font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.3)}
        .t{font-weight:600;margin-bottom:2px}.m{color:#a3a3a3;font-size:12px}
        textarea{width:100%;box-sizing:border-box;margin:10px 0 4px;min-height:64px;max-height:180px;field-sizing:content;border:0;border-radius:10px;padding:8px;background:#262626;color:#f5f5f5;font:inherit;resize:vertical}
        .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
        button{border:0;border-radius:999px;padding:6px 12px;font:600 12px system-ui,sans-serif;cursor:pointer;background:#262626;color:#e5e5e5}
        button.p{background:#f5f5f5;color:#171717}button:disabled{opacity:.5;cursor:default}
        .tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:999px;margin-bottom:6px}
        .bad{background:#7f1d1d;color:#fecaca}.ok{background:#14532d;color:#bbf7d0}
        .status{min-height:0}.status a{color:#e5e5e5}
      </style>
      <div class="stack"></div>`;
    stackEl = root.querySelector('.stack');
    return stackEl;
  }

  function setStatus(card, html) {
    const el = card.el.querySelector('.status');
    if (el) el.innerHTML = html;
  }
  function setButtons(card, enabled) {
    card.el.querySelectorAll('button').forEach((b) => (b.disabled = !enabled));
  }

  function removeCard(id) {
    const card = cards.get(id);
    if (!card) return;
    clearTimeout(card.timer);
    card.el.remove();
    cards.delete(id);
    toBackground({ type: 'INVITE_CLEAR', id });
  }

  /** Shows how it went for a few seconds; the card is already done (and out of `cards`). */
  function finishCard(card, message) {
    clearTimeout(card.timer);
    cards.delete(card.id);
    card.el.innerHTML = `<div class="m" style="color:#e5e5e5">${esc(message)}</div>`;
    toBackground({ type: 'INVITE_CLEAR', id: card.id });
    setTimeout(() => card.el.remove(), 6000);
  }

  function showCard(c) {
    const r = c.r;
    const added = Boolean(r.added);
    const clash = Boolean(r.conflict) && !added;
    const asks = r.asks && r.asks.length > 1 ? r.asks.map((a) => a.label).join(' or ') : r.when.label;
    const el = document.createElement('div');
    el.className = 'c';
    el.innerHTML = `
      <div class="tag ${clash ? 'bad' : 'ok'}">${added ? 'Added to your calendar' : clash ? (r.conflict === 'recharge_time' ? 'Recharge time' : 'Low-energy day') : 'You’re free'}</div>
      <div class="t">${r.agreed ? `${esc(displayName(c.chatName))} said yes: ${esc(r.when.label)}` : `${esc(displayName(c.chatName))} asked to meet ${esc(asks)}`}</div>
      <div class="m">${esc(added ? r.addedMessage || r.explanation : r.explanation)}</div>
      <textarea>${esc(r.draft || '')}</textarea>
      <div class="m status"></div>
      <div class="row">
        ${
          added
            ? '<button class="p" data-a="send">Send</button>'
            : clash
            ? '<button class="p" data-a="send">Send</button><button data-a="go">Go anyway</button>'
            : '<button class="p" data-a="send">Send &amp; add to calendar</button><button data-a="go">Just add</button>'
        }
        <button data-a="later">Not now</button>
      </div>`;
    stack().appendChild(el);
    const card = { ...c, el, clash, timer: null, left: AUTO_SEND_SECONDS, busy: false };
    cards.set(c.id, card);

    el.addEventListener('click', async (e) => {
      const a = e.target.closest && e.target.closest('[data-a]');
      if (!a || card.busy) return;
      e.preventDefault();
      if (a.dataset.a === 'send') doSend(card, false);
      if (a.dataset.a === 'stop') stopCountdown(card);
      if (a.dataset.a === 'later') {
        markHandled(card);
        removeCard(card.id);
      }
      if (a.dataset.a === 'go') {
        card.busy = true;
        markHandled(card);
        finishCard(card, await addToCalendar(card));
      }
    });

    // Busy (plans or recharge time): the "no" goes out by itself, no questions. Free: saying
    // yes always waits for you (Send / Not now).
    if (clash) tickCountdown(card);
    else setStatus(card, 'Nothing is sent until you press Send.');
    if (document.hidden || !document.hasFocus()) {
      toBackground({
        type: 'INVITE_NOTIFY',
        id: card.id,
        title: r.agreed ? `${displayName(card.chatName)} said yes: ${r.when.label}` : `${displayName(card.chatName)} asked to meet ${asks}`,
        message: `${r.explanation} Reply: “${r.draft}”`,
        auto: clash,
        free: !clash,
      });
    }
  }

  async function addToCalendar(card) {
    const res = await apiCall('/invites/accept', 'POST', { personName: card.chatName, start: card.r.when.start, end: card.r.when.end });
    return res ? res.message : 'Couldn’t reach Downtime. Is the server running?';
  }

  function tickCountdown(card) {
    if (!cards.has(card.id) || card.busy) return;
    // Only typing in the card pauses it (with a 2 s countdown, hovering mustn't stop it).
    const editing = card.el.getRootNode().activeElement === card.el.querySelector('textarea');
    if (!editing) card.left -= 1;
    if (card.left <= 0) return doSend(card, true);
    setStatus(card, `Sending by itself in ${card.left}s${editing ? ' (paused while you’re here)' : ''} · <a href="#" data-a="stop">Don’t send</a>`);
    card.timer = setTimeout(() => tickCountdown(card), 1000);
  }

  function stopCountdown(card) {
    clearTimeout(card.timer);
    card.timer = null;
    setStatus(card, 'Won’t send by itself. Press Send when you want to.');
  }

  async function doSend(card, auto) {
    if (card.busy) return;
    clearTimeout(card.timer);
    const text = ((card.el.querySelector('textarea') || {}).value || '').trim();
    if (!text) return setStatus(card, 'Write a reply first.');
    // Sending by itself never pulls you out of a chat you're in the middle of.
    if (auto && currentChat() !== card.chatName && Date.now() - lastTyping < 3_000) {
      setStatus(card, 'Waiting until you’ve stopped typing… · <a href="#" data-a="stop">Don’t send</a>');
      card.timer = setTimeout(() => doSend(card, true), 2_000);
      return;
    }
    card.busy = true;
    setButtons(card, false);
    setStatus(card, 'Sending…');
    const res = await sendReply(card.chatName, text, card.ts);
    if (res.status === 'failed') {
      card.busy = false;
      setButtons(card, true);
      setStatus(card, esc(res.message));
      if (auto) toBackground({ type: 'INVITE_NOTIFY', id: card.id, title: `Didn't send to ${displayName(card.chatName)}`, message: res.message, auto: false });
      return;
    }
    markHandled(card);
    // You said yes: it goes in the calendar too (and the autopilot moves recharge time).
    const added = !card.clash && !card.r.added && res.status !== 'skipped' ? ` ${await addToCalendar(card)}` : '';
    finishCard(card, res.message + added);
  }

  // -- finding invites --
  const cardFor = (chatName) => [...cards.values()].find((c) => c.chatName === chatName) || null;

  /** One card per chat, answering every unanswered invite in it (oldest first). */
  async function considerChat(chatName, invites, source) {
    if (inviteMode === 'off') return;
    const fresh = invites.filter((i) => !handledInvites.includes(i.key));
    const existing = cardFor(chatName);
    if (!fresh.length) return;
    const sig = fresh.map((i) => i.key).join(',');
    if (existing && (existing.busy || existing.sig === sig || (source === 'list' && fresh.every((i) => existing.keys.includes(i.key))))) return;
    if (checkedInvites.has(sig)) return;
    checkedInvites.add(sig);
    const newest = fresh[fresh.length - 1];
    const r = await apiCall('/invites/check', 'POST', {
      personName: chatName,
      messages: fresh.map((i) => ({ text: i.text, sentAt: new Date(i.ts).toISOString() })),
      key: newest.key,
      replyTo: newest.replyTo || undefined,
    });
    if (!r || !r.invite || !r.when || !r.draft || inviteMode === 'off') return;
    const now = cardFor(chatName);
    if (now && now.busy) return;
    if (now) removeCard(now.id); // a newer message: this answer covers it too
    showCard({ id: newest.key, sig, keys: fresh.map((i) => i.key), chatName, ts: newest.ts, r });
  }

  /** The open chat, read in full. */
  function checkInvites(chatName, messages) {
    if (inviteMode === 'off') return;
    const card = cardFor(chatName);
    if (card && !card.busy && youRepliedSince(messages, card.ts)) removeCard(card.id); // you answered yourself
    const pending = findPendingInvites(messages).map((i) => ({ ...i, key: inviteKey(chatName, i) }));
    if (pending.length) considerChat(chatName, pending, 'open');
  }

  /** Unread chats in the list, from their preview (every few seconds at most). */
  let lastListCheck = 0;
  let listStats = { rows: 0, invites: 0 };
  function checkListInvites() {
    if (inviteMode === 'off' || Date.now() - lastListCheck < 3000) return;
    lastListCheck = Date.now();
    const rows = readChatList(document);
    const invites = listInvites(rows);
    listStats = { rows: rows.length, invites: invites.length };
    const open = currentChat();
    for (const inv of invites) if (inv.chatName !== open) considerChat(inv.chatName, [inv], 'list');
  }

  // Buttons on the desktop notification (relayed by background.js).
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'INVITE_ACTION') return;
    const card = cards.get(msg.id);
    if (!card) return;
    if (msg.action === 'send') doSend(card, false);
    if (msg.action === 'stop') stopCountdown(card);
    if (msg.action === 'dismiss') {
      markHandled(card);
      removeCard(card.id);
    }
  });

  // Replies you chose to send from the phone or web app ("Send on WhatsApp").
  let outboxBusy = false;
  setInterval(async () => {
    if (outboxBusy) return;
    outboxBusy = true;
    try {
      for (const item of (await apiCall('/invites/outbox', 'GET')) || []) {
        // Don't pull you out of a chat you're typing in on the computer: wait up to a minute.
        for (let i = 0; i < 12 && currentChat() !== item.chatName && Date.now() - lastUserInput < 15_000; i++) await sleep(5000);
        const res = await sendReply(item.chatName, item.text, Date.parse(item.since) || 0);
        await apiCall(`/invites/outbox/${item.id}`, 'POST', { status: res.status === 'typed' ? 'failed' : res.status, message: res.message });
        const card = cardFor(item.chatName);
        if (card && res.status !== 'failed') {
          markHandled(card);
          removeCard(card.id);
        }
      }
    } finally {
      outboxBusy = false;
    }
  }, 5000);

  let scanTimeout = null;
  function scheduleScan() {
    if (scanTimeout) return;
    scanTimeout = setTimeout(() => {
      scanTimeout = null;
      try {
        scan();
      } catch (err) {
        console.warn('[downtime] scan failed, WhatsApp Web DOM may have changed', err);
        reportDebug({ chatName: null, note: `Scan error: ${String(err)}` });
      }
    }, 800);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.body, { childList: true, subtree: true });
  scheduleScan();

  setInterval(() => {
    for (const chatName of sessionByChat.keys()) flushChat(chatName);
  }, FLUSH_INTERVAL_MS);

  // The popup's "Sync now" button: flush immediately instead of waiting 20s.
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'FLUSH_NOW') {
      scan();
      for (const chatName of sessionByChat.keys()) {
        const state = sessionByChat.get(chatName);
        state.lastFlushedCount = -1;
        flushChat(chatName);
      }
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && typeof document !== 'undefined') {
  startContentScript();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parsePrePlainTimestamp,
    computeSignals,
    yourReplyGapsMin,
    theirReplyGapsMin,
    senderOf,
    parseMessages,
    parseRows,
    parseDividerDate,
    findPendingInvite,
    findPendingInvites,
    isInviteText,
    inviteKey,
    youRepliedSince,
    parseListTime,
    readChatList,
    listInvites,
    domSummary,
    getOpenChatName,
    isMonthFirstLocale,
  };
}
