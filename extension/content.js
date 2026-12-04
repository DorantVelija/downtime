// Passive background reader for whichever WhatsApp Web chat is open. Selectors here are
// based on WhatsApp Web's long-standing (if unofficial) DOM anchors — `data-pre-plain-text`
// on each message and `message-in`/`message-out` ancestor classes. These can change if
// WhatsApp ships a redesign; everything is wrapped defensively and the popup's "Load demo
// data" button is the guaranteed fallback for a live demo if scraping ever breaks.

const FLUSH_INTERVAL_MS = 20_000;
const PERSONALITY_READ_THRESHOLD = 10; // out-messages collected before asking for a read
const CONVERSATION_GAP_MS = 3 * 60 * 60 * 1000; // 3h gap = a new conversation "start"
const FILLER_WORDS = new Set(['ok', 'okay', 'k', 'kk', 'sure', 'lol', 'lmao', 'yeah', 'yep', 'nah', 'np', 'cool']);

/** chat name -> { messages: [{direction, ts, text}], outSnippets: string[], lastFlushedCount } */
const sessionByChat = new Map();
/** every out->in or in->out reply gap seen across all chats this session, for your baseline */
const allReplyGapsMin = [];

function getOpenChatName() {
  const candidates = [
    '#main header span[title]',
    '[data-testid="conversation-info-header"] span[title]',
    '#main header ._ao3e',
  ];
  for (const sel of candidates) {
    const el = document.querySelector(sel);
    if (el?.textContent?.trim()) return el.textContent.trim();
  }
  return null;
}

function parseMessages() {
  const nodes = document.querySelectorAll('div.copyable-text[data-pre-plain-text]');
  const messages = [];
  for (const node of nodes) {
    const pre = node.getAttribute('data-pre-plain-text') || '';
    const match = pre.match(/^\[(.*?)\]/);
    const ts = match ? Date.parse(match[1].replace(',', '')) : NaN;
    const direction = node.closest('.message-out') ? 'out' : node.closest('.message-in') ? 'in' : null;
    const textEl = node.querySelector('span.selectable-text');
    const text = textEl?.textContent ?? '';
    if (!direction || !text) continue;
    messages.push({ direction, ts: Number.isNaN(ts) ? Date.now() : ts, text, key: `${direction}:${pre}:${text.slice(0, 30)}` });
  }
  return messages;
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

function computeSignals(chatState) {
  const msgs = chatState.messages;
  const out = msgs.filter((m) => m.direction === 'out');
  const inc = msgs.filter((m) => m.direction === 'in');
  if (out.length === 0 && inc.length === 0) return null;

  // Reply gaps: time from one message to the next message of the opposite direction.
  const replyGapsMin = [];
  let starts = { in: 0, out: 0 };
  for (let i = 1; i < msgs.length; i++) {
    const prev = msgs[i - 1];
    const cur = msgs[i];
    const gapMs = cur.ts - prev.ts;
    if (gapMs > CONVERSATION_GAP_MS) starts[cur.direction] += 1;
    if (cur.direction !== prev.direction && gapMs >= 0 && gapMs < 12 * 3_600_000) {
      replyGapsMin.push(gapMs / 60_000);
      allReplyGapsMin.push(gapMs / 60_000);
    }
  }
  if (msgs.length) starts[msgs[0].direction] += 1;

  const median = (arr) => {
    if (!arr.length) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  const yourMedianReply = median(replyGapsMin) ?? 60;
  const overallMedianReply = median(allReplyGapsMin) ?? yourMedianReply;
  const replySpeedRatio = overallMedianReply > 0 ? yourMedianReply / overallMedianReply : 1;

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

  return {
    msgsIn: inc.length,
    msgsOut: out.length,
    medianReplyMin: Math.round(yourMedianReply),
    initiated,
    lengthRatio: Math.round(lengthRatio * 100) / 100,
    dryRatio: Math.round(dryRatio * 100) / 100,
    enthusiasm: Math.round(enthusiasm * 100) / 100,
    formality: Math.round(formality * 100) / 100,
    replySpeedRatio: Math.round(replySpeedRatio * 100) / 100,
  };
}

async function flushChat(chatName) {
  const state = sessionByChat.get(chatName);
  if (!state || state.messages.length === state.lastFlushedCount) return;

  const signals = computeSignals(state);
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
        // snippets only ever existed in this closure and chrome's message payload; nothing
        // left to clear locally beyond the buffer itself.
        state.outSnippets = [];
      }
    );
  }
}

function updatePopupState(chatName, signals, backendResult) {
  chrome.storage.local.get(['trackedChats'], (data) => {
    const tracked = data.trackedChats ?? {};
    tracked[chatName] = { signals, lastUpdate: Date.now(), backendOk: Boolean(backendResult?.ok) };
    chrome.storage.local.set({ trackedChats: tracked });
  });
}

function scan() {
  const chatName = getOpenChatName();
  if (!chatName) return;
  if (!sessionByChat.has(chatName)) {
    sessionByChat.set(chatName, { messages: [], outSnippets: [], lastFlushedCount: 0, personalityRequested: false });
  }
  const fresh = parseMessages();
  mergeMessages(sessionByChat.get(chatName), fresh);
}

let scanTimeout = null;
function scheduleScan() {
  if (scanTimeout) return;
  scanTimeout = setTimeout(() => {
    scanTimeout = null;
    try {
      scan();
    } catch (err) {
      console.warn('[social-battery] scan failed, WhatsApp Web DOM may have changed', err);
    }
  }, 800);
}

const observer = new MutationObserver(scheduleScan);
observer.observe(document.body, { childList: true, subtree: true });
scheduleScan();

setInterval(() => {
  for (const chatName of sessionByChat.keys()) flushChat(chatName);
}, FLUSH_INTERVAL_MS);
