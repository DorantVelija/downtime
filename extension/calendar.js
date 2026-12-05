// Downtime on Google Calendar (calendar.google.com):
//  - a floating panel (battery, 7-day bars, Fix my week, mic / type a command);
//  - auto-detect: when events on the page change (you created, moved or deleted one),
//    it asks the server to sync with Google right away, so the autopilot adds or moves
//    recharge buffers within seconds instead of waiting for the 15-minute cron;
//  - small "−45%" badges on events, showing the predicted drain.
// Nothing here reads event text for the server: the server reads Google through its own API.

(function () {
  if (window.__downtimeCalendar) return;
  window.__downtimeCalendar = true;

  const api = (path, method = 'GET', body) =>
    new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'API', path, method, body }, (res) => {
        if (chrome.runtime.lastError || !res) return reject(new Error('extension'));
        if (!res.ok) return reject(new Error(String(res.status || res.error)));
        resolve(res.data);
      });
    });

  // ---- panel ------------------------------------------------------------------------
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;right:24px;bottom:24px;z-index:2147483000;';
  document.documentElement.appendChild(holder);
  const shadow = holder.attachShadow({ mode: 'open' });

  let lastNotificationId = null;

  async function syncNow() {
    try {
      const r = await api('/calendar/sync', 'POST');
      const news = await newAutopilotNotes();
      await paintBadges();
      if (news.length) return news.join(' ');
      return r && typeof r.synced === 'number' ? `Synced ${r.synced} events. Buffers are up to date.` : null;
    } catch {
      return 'Sync failed. Is Google connected in the Downtime app?';
    }
  }

  const panel = DowntimePanel.create(shadow, { api, mode: 'floating', onSync: syncNow });

  // What the autopilot just did ("Protected 2h after Dinner with Ana").
  async function newAutopilotNotes() {
    try {
      if (lastNotificationId === null) {
        const { dtLastNote } = await chrome.storage.local.get('dtLastNote');
        lastNotificationId = dtLastNote ?? 0;
      }
      const list = await api(`/notifications?after=${lastNotificationId}`);
      if (!list.length) return [];
      lastNotificationId = list[list.length - 1].id;
      chrome.storage.local.set({ dtLastNote: lastNotificationId });
      return list.filter((n) => n.kind === 'autopilot').map((n) => n.title);
    } catch {
      return [];
    }
  }

  // ---- auto-detect changes ------------------------------------------------------------
  // Google renders each event chip with a data-eventid attribute. When the set changes
  // (new/moved/deleted event, or you switched week), sync, at most every 20 seconds.
  let lastSignature = '';
  let syncTimer = null;
  let lastSyncAt = 0;

  function signature() {
    return [...document.querySelectorAll('[data-eventid]')]
      .map((el) => `${el.getAttribute('data-eventid')}@${el.getBoundingClientRect().top | 0}`)
      .sort()
      .join('|');
  }

  function onDomChange() {
    const sig = signature();
    if (sig === lastSignature) return;
    const firstLoad = lastSignature === '';
    lastSignature = sig;
    paintBadges();
    if (firstLoad) return;
    clearTimeout(syncTimer);
    const wait = Math.max(4000, 20000 - (Date.now() - lastSyncAt));
    syncTimer = setTimeout(async () => {
      lastSyncAt = Date.now();
      const news = await syncNow();
      await panel.refresh();
      if (news && !/^Synced/.test(news)) panel.toast(news);
    }, wait);
  }

  let domTimer = null;
  new MutationObserver(() => {
    clearTimeout(domTimer);
    domTimer = setTimeout(onDomChange, 1200);
  }).observe(document.body, { childList: true, subtree: true });

  // ---- cost badges ----------------------------------------------------------------------
  let costCache = { at: 0, data: null };

  /** data-eventid is base64 of "<eventId> <calendar>"; the first part is Google's event id. */
  function googleIdOf(el) {
    const raw = el.getAttribute('data-eventid') || '';
    try {
      const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(b64 + '==='.slice((b64.length + 3) % 4));
      return decoded.split(' ')[0];
    } catch {
      return null;
    }
  }

  async function paintBadges() {
    if (Date.now() - costCache.at > 30000) {
      try {
        costCache = { at: Date.now(), data: await api('/calendar/costs') };
      } catch {
        return;
      }
    }
    const { costs } = costCache.data || { costs: {} };
    for (const el of document.querySelectorAll('[data-eventid]')) {
      const id = googleIdOf(el);
      const info = id && costs[id];
      const existing = el.querySelector(':scope > .downtime-badge');
      if (!info) {
        if (existing) existing.remove();
        continue;
      }
      const text = info.cost < 0 ? `+${-info.cost}%` : `−${info.cost}%`;
      if (existing && existing.textContent === text) continue;
      const badge = existing || document.createElement('span');
      badge.className = 'downtime-badge';
      badge.textContent = text;
      badge.title = `Downtime: predicted ${info.cost < 0 ? 'recharge' : 'drain'}`;
      const bg = info.cost < 0 ? '#16a34a' : info.cost >= 40 ? '#dc2626' : 'rgba(0,0,0,.55)';
      badge.style.cssText = `position:absolute;right:3px;top:3px;z-index:5;padding:0 5px;border-radius:8px;font:600 10px/16px system-ui,sans-serif;color:#fff;background:${bg};pointer-events:none;`;
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      if (!existing) el.appendChild(badge);
    }
  }

  // First pass once Calendar has rendered, then refresh the panel every 2 minutes.
  setTimeout(onDomChange, 2500);
  setInterval(() => {
    if (!document.hidden) panel.refresh();
  }, 120000);
})();
