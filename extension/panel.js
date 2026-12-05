// The Downtime panel: battery, 7-day bars (tap for why), Fix my week, and a command box
// with a mic. Used in two places: floating on Google Calendar (calendar.js, inside a
// shadow root so Google's styles can't touch it) and at the top of the extension popup.
// All server calls go through the background worker (`api`), which talks to localhost.

/* eslint-disable no-var */
var DowntimePanel = (function () {
  const ICONS = {
    moon: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12.3 2a8.5 8.5 0 1 0 9.7 11.6A7 7 0 0 1 12.3 2z"/></svg>',
    mic: '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>',
    fix: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M7.5 5.6 10 7 8.6 4.5 10 2 7.5 3.4 5 2l1.4 2.5L5 7zm12 9.8L17 14l1.4 2.5L17 19l2.5-1.4L22 19l-1.4-2.5L22 14zM22 2l-2.5 1.4L17 2l1.4 2.5L17 7l2.5-1.4L22 7l-1.4-2.5zm-7.63 5.29a1 1 0 0 0-1.41 0L1.29 18.96a1 1 0 0 0 0 1.41l2.34 2.34a1 1 0 0 0 1.41 0L16.7 11.05a1 1 0 0 0 0-1.41l-2.33-2.35zm-1.03 5.49-2.12-2.12 2.44-2.44 2.12 2.12-2.44 2.44z"/></svg>',
    sync: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/></svg>',
  };

  const CSS = `
    :host, .dt { all: initial; }
    .dt { font: 13px/1.4 Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #f5f5f5; display: block; }
    .card { background: #171717; border-radius: 18px; box-shadow: 0 12px 40px rgba(0,0,0,.35); border: 1px solid rgba(255,255,255,.08); width: 300px; overflow: hidden; }
    .popup .card { width: auto; box-shadow: none; border-radius: 0; border: 0; }
    .head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 8px 14px; }
    .logo { width: 22px; height: 22px; border-radius: 7px; background: #fff; color: #171717; display: grid; place-items: center; }
    .title { font-weight: 600; flex: 1; }
    .pct { font-weight: 600; font-variant-numeric: tabular-nums; }
    .ib { all: unset; cursor: pointer; width: 30px; height: 30px; border-radius: 999px; display: grid; place-items: center; color: #a3a3a3; }
    .ib:hover { background: #262626; color: #fff; }
    .ib.on { background: #ef4444; color: #fff; }
    .bars { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; padding: 4px 14px 10px; }
    .bar { all: unset; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 0; border-radius: 10px; }
    .bar:hover { background: #262626; }
    .track { width: 8px; height: 38px; border-radius: 99px; background: #262626; display: flex; align-items: flex-end; overflow: hidden; }
    .fill { width: 100%; border-radius: 99px; }
    .d { font-size: 10px; color: #737373; }
    .d.today { color: #fff; font-weight: 600; }
    .row { display: flex; gap: 6px; padding: 0 12px 12px; }
    .btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 999px; font-size: 12px; font-weight: 500; background: #262626; color: #e5e5e5; }
    .btn:hover { background: #333; }
    .btn.primary { background: #fff; color: #171717; }
    .btn.red { background: rgba(239,68,68,.15); color: #f87171; }
    .btn[disabled] { opacity: .5; pointer-events: none; }
    .body { padding: 0 14px 12px; max-height: 260px; overflow-y: auto; }
    .body:empty { display: none; }
    .msg { color: #d4d4d4; margin-bottom: 8px; }
    .muted { color: #737373; font-size: 12px; }
    .item { background: #202020; border-radius: 12px; padding: 9px 10px; margin-bottom: 6px; }
    .item .tag { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: #a3a3a3; margin-right: 6px; }
    .item .acts { margin-top: 6px; display: flex; gap: 6px; }
    .ask { display: flex; gap: 6px; padding: 0 12px 12px; align-items: center; }
    .ask input { all: unset; flex: 1; background: #262626; border-radius: 999px; padding: 8px 12px; font-size: 12px; color: #fff; }
    .ask input::placeholder { color: #737373; }
    .toast { margin: 0 12px 10px; padding: 8px 10px; border-radius: 12px; background: rgba(16,185,129,.12); color: #6ee7b7; font-size: 12px; }
    .err { color: #fca5a5; }
    .mini { all: unset; cursor: pointer; width: 46px; height: 46px; border-radius: 999px; background: #171717; color: #fff; display: grid; place-items: center; box-shadow: 0 8px 24px rgba(0,0,0,.3); font: 600 12px Inter, system-ui, sans-serif; }
  `;

  const colorFor = (v) => (v >= 60 ? '#22c55e' : v >= 35 ? '#f59e0b' : '#ef4444');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const DAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  /**
   * @param {HTMLElement|ShadowRoot} root
   * @param {{ api: (path: string, method?: string, body?: unknown) => Promise<any>, mode: 'floating'|'popup', onSync?: () => Promise<string|null> }} opts
   */
  function create(root, opts) {
    const style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);
    const host = document.createElement('div');
    host.className = `dt ${opts.mode === 'popup' ? 'popup' : ''}`;
    root.appendChild(host);

    let collapsed = opts.mode === 'floating' && localStorage.getItem('downtime-collapsed') === '1';
    let week = null;
    let listening = false;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

    function render() {
      if (collapsed) {
        host.innerHTML = `<button class="mini" title="Downtime">${week ? `${week.batteryNow}%` : ICONS.moon}</button>`;
        host.querySelector('.mini').onclick = () => {
          collapsed = false;
          localStorage.setItem('downtime-collapsed', '0');
          render();
        };
        return;
      }
      const today = new Date().toDateString();
      const anyRed = week && week.forecast.some((d) => d.overbooked);
      host.innerHTML = `
        <div class="card">
          <div class="head">
            <span class="logo">${ICONS.moon}</span>
            <span class="title">Downtime</span>
            <span class="pct" style="color:${week ? colorFor(week.batteryNow) : '#a3a3a3'}">${week ? `${week.batteryNow}%` : '…'}</span>
            ${opts.onSync ? `<button class="ib" data-a="sync" title="Sync Google Calendar now">${ICONS.sync}</button>` : ''}
            ${opts.mode === 'floating' ? `<button class="ib" data-a="min" title="Minimize">${ICONS.close}</button>` : ''}
          </div>
          <div class="bars">${(week ? week.forecast : [])
            .map((d) => {
              const dt = new Date(`${d.date}T12:00:00`);
              return `<button class="bar" data-day="${d.date}" title="Why ${d.endOfDayBattery}%?">
                <span class="track"><span class="fill" style="height:${Math.max(6, d.endOfDayBattery)}%;background:${colorFor(d.endOfDayBattery)}"></span></span>
                <span class="d ${dt.toDateString() === today ? 'today' : ''}">${DAY[dt.getDay()]}</span></button>`;
            })
            .join('')}</div>
          <div class="toastslot"></div>
          <div class="row">
            <button class="btn ${anyRed ? 'red' : ''}" data-a="fix">${ICONS.fix} Fix my week</button>
          </div>
          <div class="body"></div>
          <form class="ask">
            <input placeholder="Add dinner with Ana Friday at 7…" />
            ${SR ? `<button type="button" class="ib ${listening ? 'on' : ''}" data-a="mic" title="Speak">${ICONS.mic}</button>` : ''}
            <button type="submit" class="ib" title="Send">${ICONS.send}</button>
          </form>
        </div>`;

      host.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => showDay(b.getAttribute('data-day'))));
      const on = (a, fn) => {
        const el = host.querySelector(`[data-a="${a}"]`);
        if (el) el.onclick = fn;
      };
      on('fix', showFixWeek);
      on('mic', toggleMic);
      on('min', () => {
        collapsed = true;
        localStorage.setItem('downtime-collapsed', '1');
        render();
      });
      on('sync', async () => {
        setBody('<div class="muted">Syncing…</div>');
        const msg = await opts.onSync();
        await refresh();
        setBody(`<div class="msg">${esc(msg || 'Synced. Buffers are up to date.')}</div>`);
      });
      host.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const input = host.querySelector('input');
        const text = input.value.trim();
        input.value = '';
        if (text) command(text);
      };
    }

    const body = () => host.querySelector('.body');
    function setBody(html) {
      const b = body();
      if (b) b.innerHTML = html;
    }

    function toast(text) {
      const slot = host.querySelector('.toastslot');
      if (!slot) return;
      slot.innerHTML = `<div class="toast">${esc(text)}</div>`;
      setTimeout(() => (slot.innerHTML = ''), 9000);
    }

    async function refresh() {
      try {
        week = await opts.api('/predictions/week');
      } catch {
        week = null;
      }
      render();
      if (!week) setBody('<div class="msg err">Can’t reach Downtime. Is the server running (npm run dev in server/)?</div>');
    }

    async function showDay(date) {
      setBody('<div class="muted">Loading…</div>');
      const d = await opts.api(`/plan/day/${date}`).catch(() => null);
      if (!d) return setBody('<div class="msg err">Couldn’t load that day.</div>');
      const pct = (v) => (v > 0 ? `+${v}%` : v < 0 ? `−${-v}%` : '0%');
      const hm = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const rows = [
        ...d.items.map((it) => ({ start: it.start, title: it.title, cost: it.cost })),
        ...d.blocks.map((b) => ({ start: b.start, title: 'Recharge time', cost: null })),
      ].sort((a, b) => a.start.localeCompare(b.start));
      setBody(
        `<div class="msg"><b>${esc(d.label.charAt(0).toUpperCase() + d.label.slice(1))}: ${d.startBattery}% → ${d.endBattery}%</b><br>` +
          `<span class="muted">Plans ${pct(d.planEffect)} · Free time +${d.restEffect}% · Mandatory ${d.mandatoryHours}h</span></div>` +
          `<div style="margin-bottom:4px">${esc(d.verdict)}</div>` +
          (d.note ? `<div class="muted" style="margin-bottom:6px">${esc(d.note)}</div>` : '') +
          rows
            .map(
              (r) =>
                `<div class="muted" style="display:flex;gap:8px;margin-top:3px"><span style="width:58px;flex:none">${esc(hm(r.start))}</span><span style="flex:1">${esc(r.title)}</span>${
                  r.cost === null ? '' : `<span>${pct(-r.cost)}</span>`
                }</div>`
            )
            .join('')
      );
    }

    // Each change asks "Sure?" first, showing the exact WhatsApp message the people on the
    // plan will get. The safe ones (your own plans, nobody else on them) are already made
    // when this opens, if "Fix overbooked days for me" is on, with Undo.
    async function showFixWeek() {
      setBody('<div class="muted">Simulating every option…</div>');
      const plan = await opts.api('/plan/fix-week', 'POST', {}).catch(() => null);
      if (!plan) return setBody('<div class="msg err">Couldn’t build a plan.</div>');
      const names = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
      const verb = { cancel: 'Cancel', move: 'Move', shorten: 'Shorten' };
      const made = (plan.done || [])
        .map((d, i) => `<div class="item"><span class="tag">done</span>${esc(d.message)}<div class="acts"><button class="btn" data-undo="${i}">Undo</button></div></div>`)
        .join('');
      const items = plan.proposals
        .map(
          (p, i) => `<div class="item"><span class="tag">${esc(p.action)}</span>${esc(p.summary.replace(/ \((Has other invitees|It has invitees)[^)]*\)/, ''))}
            <div class="acts">${
              p.canApply
                ? `<button class="btn" data-apply="${i}">${verb[p.action]}${(p.people || []).length ? ` &amp; tell ${esc(names(p.people))}` : ' it'}…</button>`
                : '<span class="muted">It has invitees Downtime can’t message: change it with them in Calendar.</span>'
            }</div></div>`
        )
        .join('');
      const doable = plan.proposals.filter((p) => p.canApply);
      setBody(
        (made ? `<div class="msg">Done for you (only your own plans):</div>${made}` : '') +
          `<div class="msg">${esc(made && !plan.proposals.length ? 'That was all it needed.' : plan.message)}</div>` +
          (doable.length > 1 ? `<div class="acts" style="margin:0 0 8px"><button class="btn primary" data-all>Fix all ${doable.length}…</button></div>` : '') +
          items
      );
      if (made) refresh();
      body()
        .querySelectorAll('[data-undo]')
        .forEach((btn) => {
          btn.onclick = async () => {
            btn.setAttribute('disabled', '');
            const d = plan.done[Number(btn.dataset.undo)];
            const r = await opts.api('/plan/undo', 'POST', { eventId: d.eventId, start: d.start, end: d.end }).catch(() => ({ message: 'Couldn’t undo it.' }));
            btn.parentElement.innerHTML = `<span class="muted">${esc(r.message)}</span>`;
            refresh().then(() => toast(r.message));
          };
        });
      /** Replaces `box`'s content with a question, Yes / No. Yes runs `go`; No puts it back. */
      const confirmIn = (box, html, yesLabel, go) => {
        const before = box.innerHTML;
        box.innerHTML = `<div class="msg">${html}</div><div style="display:flex;gap:6px"><button class="btn primary" data-yes>${esc(yesLabel)}</button><button class="btn" data-no>No</button></div>`;
        box.querySelector('[data-no]').onclick = () => {
          box.innerHTML = before;
          wire();
        };
        box.querySelector('[data-yes]').onclick = async (e) => {
          e.target.setAttribute('disabled', '');
          e.target.textContent = 'Doing it…';
          await go();
        };
      };
      const wire = () => {
        const all = body().querySelector('[data-all]');
        if (all) {
          all.onclick = () => {
            const everyone = [...new Set(doable.flatMap((p) => p.people || []))];
            confirmIn(
              all.parentElement,
              `Make all ${doable.length} changes?${doable.some((p) => p.action === 'cancel') ? ' Cancelled plans get parked, not lost.' : ''}${
                everyone.length ? ` ${esc(names(everyone))} will get a WhatsApp message (shown when you tap each change).` : ''
              }`,
              'Yes, make them',
              async () => {
                const msgs = [];
                for (const p of doable) msgs.push((await opts.api('/plan/apply', 'POST', p).catch(() => ({ message: '' }))).message);
                setBody(`<div class="msg">${esc(msgs.filter(Boolean).join(' '))}</div>`);
                refresh().then(() => toast('Done'));
              }
            );
          };
        }
        body()
          .querySelectorAll('[data-apply]')
          .forEach((btn) => {
            btn.onclick = () => {
              const p = plan.proposals[Number(btn.dataset.apply)];
              const q = p.action === 'cancel' ? `Cancel ${esc(p.title)}? It gets parked, not lost.` : `${verb[p.action]} ${esc(p.title)}?`;
              const msgs = (p.messages || []).map((m) => `<br />${esc(m.name)} gets on WhatsApp: <i>“${esc(m.text)}”</i>`).join('');
              const box = btn.parentElement;
              confirmIn(box, q + msgs, `Yes, ${verb[p.action].toLowerCase()} it${(p.messages || []).length ? ' and send' : ''}`, async () => {
                const r = await opts.api('/plan/apply', 'POST', p).catch(() => ({ message: 'Couldn’t make that change.' }));
                box.innerHTML = `<span class="muted">${esc(r.message)}</span>`;
                refresh().then(() => toast(r.message));
              });
            };
          });
      };
      wire();
    }

    function speak(text) {
      if ('speechSynthesis' in window) {
        speechSynthesis.cancel();
        speechSynthesis.speak(new SpeechSynthesisUtterance(text));
      }
    }

    async function command(text) {
      setBody(`<div class="muted">“${esc(text)}”</div>`);
      const r = await opts.api('/voice/command', 'POST', { text }).catch(() => null);
      if (!r) return setBody('<div class="msg err">Couldn’t reach Downtime.</div>');
      setBody(
        `<div class="muted" style="margin-bottom:6px">“${esc(text)}”</div><div class="msg">${esc(r.reply)}</div>` +
          (r.awaitingConfirmation ? '<div class="acts" style="display:flex;gap:6px"><button class="btn primary" data-yes>Yes</button><button class="btn" data-no>No</button></div>' : '')
      );
      if (opts.mode === 'floating' || listening) speak(r.reply);
      const yes = body().querySelector('[data-yes]');
      if (yes) {
        yes.onclick = () => command('yes');
        body().querySelector('[data-no]').onclick = () => command('no');
      }
      if (r.changed) refresh();
    }

    function toggleMic() {
      if (!SR) return;
      if (listening && toggleMic.rec) {
        toggleMic.rec.stop();
        return;
      }
      const rec = new SR();
      toggleMic.rec = rec;
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      let finalText = '';
      rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
          else interim += e.results[i][0].transcript;
        }
        setBody(`<div class="muted">${esc(finalText || interim)}…</div>`);
      };
      rec.onerror = (e) => {
        setBody(
          `<div class="msg err">${e.error === 'not-allowed' ? 'Microphone is blocked on this page. Allow it in the address bar, or type instead.' : `Mic error: ${esc(e.error)}`}</div>`
        );
      };
      rec.onend = () => {
        listening = false;
        render();
        if (finalText.trim()) command(finalText.trim());
      };
      listening = true;
      render();
      setBody('<div class="muted">Listening…</div>');
      rec.start();
    }

    refresh();
    return { refresh, toast, command };
  }

  return { create };
})();
