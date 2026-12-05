// Downtime panel at the top (battery, Fix my week, type a command), WhatsApp below.
(function mountPanel() {
  const el = document.getElementById('panel');
  if (!el || typeof DowntimePanel === 'undefined') return;
  const api = (path, method = 'GET', body) =>
    new Promise((resolve, reject) =>
      chrome.runtime.sendMessage({ type: 'API', path, method, body }, (res) =>
        !res || !res.ok ? reject(new Error('api')) : resolve(res.data)
      )
    );
  DowntimePanel.create(el.attachShadow({ mode: 'open' }), { api, mode: 'popup' });
})();

function replyText(s) {
  if (s.medianReplyMin === null || s.medianReplyMin === undefined) return 'no replies from you yet';
  const m = s.medianReplyMin < 1 ? 'under a minute' : s.medianReplyMin < 60 ? `${Math.round(s.medianReplyMin)} min` : `${Math.round(s.medianReplyMin / 60)} h`;
  const r = s.replySpeedRatio;
  const vs = r <= 0.8 ? 'faster than usual' : r >= 1.4 ? 'slower than usual' : 'your usual pace';
  return `you reply in ${m} (${vs})`;
}

function setStatus(ok) {
  document.getElementById('statusDot').classList.toggle('ok', ok);
  document.getElementById('statusText').textContent = ok ? 'Backend connected' : 'Backend not reachable (is it running on :4000?)';
}

// Built with DOM nodes + textContent, never innerHTML: chat names come from WhatsApp and
// could contain markup.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function render(tracked) {
  const container = document.getElementById('chats');
  container.replaceChildren();
  const entries = Object.entries(tracked || {});
  if (entries.length === 0) {
    container.appendChild(el('div', 'empty', 'Open a chat on WhatsApp Web to start passively reading signals.'));
    return;
  }
  for (const [name, info] of entries) {
    const s = info.signals;
    const card = el('div', 'chat');
    card.appendChild(el('div', 'name', name));
    card.appendChild(
      el(
        'div',
        'meta',
        `in ${s.msgsIn} / out ${s.msgsOut} · ${replyText(s)} · ` +
          `you start ${Math.round(s.initiated * 100)}% · ${info.backendOk ? 'synced' : 'NOT synced'} ${new Date(info.lastUpdate).toLocaleTimeString()}`
      )
    );
    container.appendChild(card);
  }
}

function renderDebug(debug) {
  const box = document.getElementById('debug');
  box.replaceChildren();
  if (!debug) {
    box.appendChild(el('div', '', 'Live check: open WhatsApp Web and a chat (reload the WhatsApp tab after installing).'));
    return;
  }
  const line = (label, value) => {
    const row = el('div');
    row.appendChild(el('b', '', `${label}: `));
    row.appendChild(document.createTextNode(String(value)));
    box.appendChild(row);
  };
  line('Chat detected', debug.chatName || 'none');
  if (debug.chatName) {
    line('Messages on screen', `${debug.visibleMessages} (${debug.inCount} in / ${debug.outCount} out)`);
    line('Collected this session', debug.totalCollected);
    line('Unreadable timestamps', debug.unparsedTimestamps);
  }
  if (debug.mode) line('Reader', debug.mode === 'rows' ? 'row fallback' : 'classic');
  line('Status', debug.note);
  line('Last scan', new Date(debug.at).toLocaleTimeString());
  if (debug.diagnostics) {
    // Structure only (counts, attribute names), never message text: safe to paste.
    const btn = el('button', 'secondary', 'Copy diagnostics');
    btn.style.marginTop = '6px';
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(JSON.stringify({ chatName: debug.chatName ? '(found)' : null, ...debug.diagnostics }, null, 1));
      btn.textContent = 'Copied: paste it to Claude';
    });
    box.appendChild(btn);
  }
}

chrome.runtime.sendMessage({ type: 'PING_BACKEND' }, (res) => setStatus(Boolean(res && res.ok)));
chrome.storage.local.get(['trackedChats', 'debug'], (data) => {
  render(data.trackedChats);
  renderDebug(data.debug);
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.trackedChats) render(changes.trackedChats.newValue);
  if (changes.debug) renderDebug(changes.debug.newValue);
});

document.getElementById('syncBtn').addEventListener('click', () => {
  chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }, (tabs) => {
    if (!tabs.length) {
      renderDebug({ chatName: null, note: 'No WhatsApp Web tab open.', at: Date.now() });
      return;
    }
    for (const tab of tabs) chrome.tabs.sendMessage(tab.id, { type: 'FLUSH_NOW' }, () => void chrome.runtime.lastError);
  });
});

// Demo chats. "Blerina Krasniqi" and "Jovan" link to people already in the demo calendar;
// "Mila" is new. Their-side numbers make the profiles show traits (warm, demanding, stressful).
const DEMO_CONTACTS = [
  {
    handle: 'Blerina Krasniqi',
    signals: { msgsIn: 42, msgsOut: 51, medianReplyMin: 4, initiated: 0.6, lengthRatio: 1.3, dryRatio: 0.05, enthusiasm: 0.8, formality: 0.02, replySpeedRatio: 0.4, theirStress: 0.02, theirWarmth: 0.45, theirRequests: 0.1, theirReplyMin: 5 },
    snippets: ["haha yes!! can't wait", 'omg tell me everything', "miss you, let's do coffee soon"],
  },
  {
    handle: 'Jovan',
    signals: { msgsIn: 30, msgsOut: 22, medianReplyMin: 6, initiated: 0.15, lengthRatio: 0.5, dryRatio: 0.3, enthusiasm: 0.05, formality: 0.3, replySpeedRatio: 0.9, theirStress: 0.2, theirWarmth: 0.03, theirRequests: 0.55, theirReplyMin: 3 },
    snippets: ['Sounds good.', 'Will do.', 'Noted, thanks.'],
  },
  {
    handle: 'Mila',
    signals: { msgsIn: 18, msgsOut: 9, medianReplyMin: 180, initiated: 0.1, lengthRatio: 0.6, dryRatio: 0.5, enthusiasm: 0.1, formality: 0.1, replySpeedRatio: 1.9, theirStress: 0.25, theirWarmth: 0.05, theirRequests: 0.3, theirReplyMin: 20 },
    snippets: ['ok', 'sure, sounds fine', 'k talk later'],
  },
];

document.getElementById('demoBtn').addEventListener('click', () => {
  for (const contact of DEMO_CONTACTS) {
    // Signals first, then the personality read, so the person row exists before the read is stored.
    chrome.runtime.sendMessage(
      { type: 'SIGNAL_UPDATE', payload: { handle: contact.handle, displayName: contact.handle, ...contact.signals } },
      (res) => {
        chrome.storage.local.get(['trackedChats'], (data) => {
          const tracked = data.trackedChats || {};
          tracked[contact.handle] = { signals: contact.signals, lastUpdate: Date.now(), backendOk: Boolean(res && res.ok) };
          chrome.storage.local.set({ trackedChats: tracked });
        });
        chrome.runtime.sendMessage({
          type: 'PERSONALITY_READ',
          payload: {
            handle: contact.handle,
            displayName: contact.handle,
            snippets: contact.snippets,
            signals: { replySpeedRatio: contact.signals.replySpeedRatio, dryness: contact.signals.dryRatio, enthusiasm: contact.signals.enthusiasm },
          },
        });
      }
    );
  }
});

// ---- opt-in scrolling tracker -------------------------------------------------------------
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function renderScreenTime(screenTime, enabled) {
  const out = document.getElementById('screenTimeToday');
  if (!enabled) {
    out.textContent = 'Off.';
    return;
  }
  const day = (screenTime || {})[todayKey()] || {};
  const parts = Object.entries(day).map(([cat, v]) => `${cat} ${v.minutes}m${v.late ? ` (${v.late}m after midnight)` : ''}`);
  out.textContent = parts.length ? `Today: ${parts.join(', ')}` : 'On. Nothing counted yet today.';
}

const toggle = document.getElementById('screenTimeToggle');
chrome.storage.local.get(['screenTimeEnabled', 'screenTime'], (data) => {
  toggle.checked = Boolean(data.screenTimeEnabled);
  renderScreenTime(data.screenTime, toggle.checked);
});
toggle.addEventListener('change', () => {
  chrome.storage.local.set({ screenTimeEnabled: toggle.checked });
  chrome.storage.local.get(['screenTime'], (data) => renderScreenTime(data.screenTime, toggle.checked));
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.screenTime) renderScreenTime(changes.screenTime.newValue, toggle.checked);
});

const inviteToggle = document.getElementById('inviteToggle');
chrome.storage.local.get('inviteHelper', (d) => {
  inviteToggle.checked = d.inviteHelper !== false;
});
inviteToggle.addEventListener('change', () => chrome.storage.local.set({ inviteHelper: inviteToggle.checked }));
