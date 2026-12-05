// Runs in the extension's own context (not the page's), so it isn't subject to
// web.whatsapp.com's CSP — this is where all calls to the local backend happen.
const API_BASE = 'http://localhost:4000/api';

/** ok reflects the HTTP status too, so a 4xx/5xx shows as "NOT synced" in the popup. */
function call(path, init) {
  return fetch(`${API_BASE}${path}`, init).then(async (r) => ({ ok: r.ok, status: r.status, data: await r.json().catch(() => null) }));
}

function post(path, payload) {
  return call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // The invite reply helper on WhatsApp Web: a desktop notification with Send / Not now.
  if (msg.type === 'INVITE_NOTIFY' && sender.tab) {
    chrome.notifications.create(`invite:${sender.tab.id}:${encodeURIComponent(msg.id)}`, {
      type: 'basic',
      iconUrl: 'icon128.png',
      title: String(msg.title || 'Downtime').slice(0, 120),
      message: String(msg.message || '').slice(0, 400),
      contextMessage: msg.auto ? 'Downtime · sends by itself in 30s' : 'Downtime',
      buttons: msg.auto
        ? [{ title: 'Send now' }, { title: "Don't send" }]
        : msg.free
          ? [{ title: 'Say yes & add to calendar' }, { title: 'Not now' }]
          : [{ title: 'Send' }, { title: 'Not now' }],
      requireInteraction: true,
      priority: 2,
    });
    return;
  }
  if (msg.type === 'INVITE_CLEAR' && sender.tab) {
    chrome.notifications.clear(`invite:${sender.tab.id}:${encodeURIComponent(msg.id)}`);
    return;
  }

  const respond = (promise) => {
    promise.then(sendResponse).catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true; // keep the message channel open for the async response
  };

  if (msg.type === 'SIGNAL_UPDATE') return respond(post('/message-stats', msg.payload));
  if (msg.type === 'PERSONALITY_READ') return respond(post('/message-stats/personality-read', msg.payload));
  if (msg.type === 'PING_BACKEND') return respond(call('/health'));
  // The Downtime panel (Google Calendar page and popup). Only our own API, only these methods.
  if (msg.type === 'API' && typeof msg.path === 'string' && msg.path.startsWith('/') && !msg.path.includes('..')) {
    const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(msg.method) ? msg.method : 'GET';
    return respond(
      call(msg.path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify(msg.body ?? {}),
      })
    );
  }
});

function parseInviteNotification(notificationId) {
  const m = /^invite:(\d+):(.*)$/.exec(notificationId);
  return m ? { tabId: Number(m[1]), id: decodeURIComponent(m[2]) } : null;
}

/** Brings the WhatsApp tab to the front (sending works best there, and you see it go). */
async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
  if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
}

chrome.notifications.onButtonClicked.addListener(async (notificationId, index) => {
  const n = parseInviteNotification(notificationId);
  if (!n) return;
  chrome.notifications.clear(notificationId);
  const { inviteMode } = await chrome.storage.local.get('inviteMode');
  const action = index === 0 ? 'send' : inviteMode === 'auto' ? 'stop' : 'dismiss';
  if (action === 'send') await focusTab(n.tabId);
  chrome.tabs.sendMessage(n.tabId, { type: 'INVITE_ACTION', id: n.id, action }).catch(() => undefined);
});

chrome.notifications.onClicked.addListener((notificationId) => {
  const n = parseInviteNotification(notificationId);
  if (!n) return;
  chrome.notifications.clear(notificationId);
  focusTab(n.tabId);
});

// Scrolling tracking was removed (0.5.0). Clear what older versions stored.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove(['screenTime', 'screenTimeEnabled']);
});
