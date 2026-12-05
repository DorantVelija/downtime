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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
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

// ---------------------------------------------------------------------------------------
// Opt-in scrolling tracker (off by default; toggle in the popup).
// Once a minute: if you're actively using the computer and the focused Chrome tab is a
// scroll-heavy site, add one minute to today's total for its category. Only the category
// and minutes leave the browser: never URLs, titles or content.
// ---------------------------------------------------------------------------------------
const SITE_CATEGORIES = {
  social: ['instagram.com', 'tiktok.com', 'facebook.com', 'x.com', 'twitter.com', 'reddit.com', 'snapchat.com', 'threads.net', 'pinterest.com'],
  video: ['youtube.com', 'netflix.com', 'twitch.tv', 'primevideo.com', 'disneyplus.com'],
  news: ['news.google.com', 'bbc.com', 'cnn.com', 'nytimes.com'],
};

function categoryOf(hostname) {
  const host = hostname.replace(/^www\./, '').replace(/^m\./, '');
  for (const [category, domains] of Object.entries(SITE_CATEGORIES)) {
    if (domains.some((d) => host === d || host.endsWith(`.${d}`))) return category;
  }
  return null;
}

function localDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

chrome.alarms.create('screen-time-tick', { periodInMinutes: 1 });

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'screen-time-tick') return;
  const { screenTimeEnabled } = await chrome.storage.local.get('screenTimeEnabled');
  if (!screenTimeEnabled) return;

  const idle = await chrome.idle.queryState(60);
  if (idle !== 'active') return;
  const win = await chrome.windows.getLastFocused({ populate: false }).catch(() => null);
  if (!win || !win.focused) return; // Chrome isn't the app you're using right now
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  if (!tab || !tab.url || !tab.url.startsWith('http')) return;
  const category = categoryOf(new URL(tab.url).hostname);
  if (!category) return;

  const now = new Date();
  const date = localDateKey(now);
  const { screenTime = {} } = await chrome.storage.local.get('screenTime');
  const day = screenTime[date] || {};
  const bucket = day[category] || { minutes: 0, late: 0, hours: {} };
  bucket.minutes += 1;
  if (now.getHours() < 5) bucket.late += 1; // after midnight
  bucket.hours = bucket.hours || {};
  bucket.hours[now.getHours()] = (bucket.hours[now.getHours()] || 0) + 1; // for "scrolling right before bed"
  day[category] = bucket;
  // keep only the last 3 days locally
  const kept = Object.fromEntries(Object.entries({ ...screenTime, [date]: day }).sort().slice(-3));
  await chrome.storage.local.set({ screenTime: kept });

  if (now.getMinutes() % 5 === 0) {
    post('/wellbeing/screen-time', { date, categories: day }).catch(() => undefined);
  }
});
