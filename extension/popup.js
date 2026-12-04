function setStatus(ok) {
  document.getElementById('statusDot').classList.toggle('ok', ok);
  document.getElementById('statusText').textContent = ok ? 'Backend connected' : 'Backend not reachable (is it running on :4000?)';
}

function render(tracked) {
  const container = document.getElementById('chats');
  const entries = Object.entries(tracked || {});
  if (entries.length === 0) {
    container.innerHTML = '<div class="empty">Open a chat on WhatsApp Web to start passively reading signals.</div>';
    return;
  }
  container.innerHTML = entries
    .map(
      ([name, info]) => `
      <div class="chat">
        <div class="name">${name}</div>
        <div class="meta">in ${info.signals.msgsIn} / out ${info.signals.msgsOut} &middot;
          reply ${info.signals.medianReplyMin}m &middot; sent ${info.backendOk ? 'synced' : 'failed'}</div>
      </div>`
    )
    .join('');
}

chrome.runtime.sendMessage({ type: 'PING_BACKEND' }, (res) => setStatus(Boolean(res?.ok)));
chrome.storage.local.get(['trackedChats'], (data) => render(data.trackedChats));
chrome.storage.onChanged.addListener((changes) => {
  if (changes.trackedChats) render(changes.trackedChats.newValue);
});

const DEMO_CONTACTS = [
  {
    handle: 'Demo: Ana',
    signals: { msgsIn: 42, msgsOut: 51, medianReplyMin: 4, initiated: 0.6, lengthRatio: 1.3, dryRatio: 0.05, enthusiasm: 0.8, formality: 0.02, replySpeedRatio: 0.4 },
    snippets: ['haha yes!! can\'t wait', 'omg tell me everything', 'miss you, let\'s do coffee soon'],
  },
  {
    handle: 'Demo: Jovan (manager)',
    signals: { msgsIn: 30, msgsOut: 22, medianReplyMin: 6, initiated: 0.15, lengthRatio: 0.5, dryRatio: 0.45, enthusiasm: 0.05, formality: 0.3, replySpeedRatio: 0.3 },
    snippets: ['Sounds good.', 'Will do.', 'Noted, thanks.'],
  },
  {
    handle: 'Demo: Mila',
    signals: { msgsIn: 18, msgsOut: 9, medianReplyMin: 180, initiated: 0.1, lengthRatio: 0.6, dryRatio: 0.5, enthusiasm: 0.1, formality: 0.1, replySpeedRatio: 1.9 },
    snippets: ['ok', 'sure, sounds fine', 'k talk later'],
  },
];

document.getElementById('demoBtn').addEventListener('click', () => {
  for (const contact of DEMO_CONTACTS) {
    chrome.runtime.sendMessage(
      { type: 'SIGNAL_UPDATE', payload: { handle: contact.handle, displayName: contact.handle, ...contact.signals } },
      (res) => {
        chrome.storage.local.get(['trackedChats'], (data) => {
          const tracked = data.trackedChats ?? {};
          tracked[contact.handle] = { signals: contact.signals, lastUpdate: Date.now(), backendOk: Boolean(res?.ok) };
          chrome.storage.local.set({ trackedChats: tracked });
        });
      }
    );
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
});
