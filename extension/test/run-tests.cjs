// Offline tests for the WhatsApp reader's logic (no browser, no WhatsApp login needed).
// Run from the project root:   node extension/test/run-tests.cjs
//
// What this does NOT cover: whether WhatsApp's live markup still matches the selectors.
// For that, load the extension, open a chat, and read the popup's "Live check" box.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loaded into a sandbox instead of require(): a "type": "module" package.json in any
// parent folder would otherwise make Node treat content.js as ESM.
const sandbox = { module: { exports: {} }, console, Date, Math, Number, String, Set, Map, Array, Object, RegExp };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf-8'), sandbox, { filename: 'content.js' });
const lib = sandbox.module.exports;

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.log(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
}

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();

console.log('timestamps');
test('24h, US date', () => assert.equal(lib.parsePrePlainTimestamp('[14:05, 12/5/2026] Ana: ', 'en-US'), at(2026, 12, 5, 14, 5)));
test('12h with PM', () => assert.equal(lib.parsePrePlainTimestamp('[2:05 PM, 12/5/2026] Ana: ', 'en-US'), at(2026, 12, 5, 14, 5)));
test('12 AM is midnight', () => assert.equal(lib.parsePrePlainTimestamp('[12:10 AM, 12/5/2026] Ana: ', 'en-US'), at(2026, 12, 5, 0, 10)));
test('European day-first (en-GB)', () => assert.equal(lib.parsePrePlainTimestamp('[09:30, 5/12/2026] Ana: ', 'en-GB'), at(2026, 12, 5, 9, 30)));
test('dotted dd.mm.yyyy (mk/sq)', () => assert.equal(lib.parsePrePlainTimestamp('[09:30, 05.12.2026] Ana: ', 'mk-MK'), at(2026, 12, 5, 9, 30)));
test('ISO yyyy-mm-dd', () => assert.equal(lib.parsePrePlainTimestamp('[21:00, 2026-12-05] Ana: ', 'sq-AL'), at(2026, 12, 5, 21, 0)));
test('unambiguous day>12 wins over locale', () => assert.equal(lib.parsePrePlainTimestamp('[10:00, 25/11/2026] A: ', 'en-US'), at(2026, 11, 25, 10, 0)));
test('two-digit year', () => assert.equal(lib.parsePrePlainTimestamp('[10:00, 12/5/26] A: ', 'en-US'), at(2026, 12, 5, 10, 0)));
test('garbage -> null', () => assert.equal(lib.parsePrePlainTimestamp('no brackets here', 'en-US'), null));

console.log('signals');
const t0 = at(2026, 12, 1, 10, 0);
const min = 60_000;
const chat = [
  { direction: 'in', ts: t0, text: 'hey are you coming tonight?' },
  { direction: 'out', ts: t0 + 4 * min, text: 'yes!! cant wait haha' }, // you replied in 4 min
  { direction: 'in', ts: t0 + 5 * min, text: 'great, 8pm at the usual place' },
  { direction: 'out', ts: t0 + 15 * min, text: 'ok' }, // 10 min
  { direction: 'out', ts: t0 + 5 * 60 * min, text: 'on my way, see you soon!' }, // new conversation you started
  { direction: 'in', ts: t0 + 5 * 60 * min + 2 * min, text: 'see you' },
];

test('only YOUR reply gaps count (in -> out)', () => assert.deepEqual([...lib.yourReplyGapsMin(chat)], [4, 10]));
test('median reply, counts, dryness, enthusiasm', () => {
  const s = lib.computeSignals(chat, 10);
  assert.equal(s.msgsIn, 3);
  assert.equal(s.msgsOut, 3);
  assert.equal(s.medianReplyMin, 10);
  assert.equal(s.dryRatio, 0.33); // "ok"
  assert.equal(s.enthusiasm, 0.67); // two of three have ! / haha
});
test('replySpeedRatio is relative to your baseline', () => {
  assert.equal(lib.computeSignals(chat, 20).replySpeedRatio, 0.5); // twice as fast as usual
  assert.equal(lib.computeSignals(chat, 5).replySpeedRatio, 2); // twice as slow
});
test('initiation: they started 1, you started 1 after a 3h+ gap', () => assert.equal(lib.computeSignals(chat, 10).initiated, 0.5));
test('empty chat -> null', () => assert.equal(lib.computeSignals([], 10), null));
test('no replies yet -> neutral ratio', () => {
  const s = lib.computeSignals([{ direction: 'in', ts: t0, text: 'hi' }], null);
  assert.equal(s.replySpeedRatio, 1);
});

console.log('DOM reading (fake WhatsApp markup)');
function fakeNode({ pre, text, rowClass, dataId }) {
  const row = { className: rowClass || '', getAttribute: (k) => (k === 'data-id' ? dataId || null : null) };
  return {
    getAttribute: (k) => (k === 'data-pre-plain-text' ? pre : null),
    querySelector: () => (text ? { textContent: text } : null),
    closest: (sel) => {
      if (sel === '.message-out') return row.className.includes('message-out') ? row : null;
      if (sel === '.message-in') return row.className.includes('message-in') ? row : null;
      if (sel === '[data-id]') return dataId ? row : null;
      return null;
    },
  };
}
function fakeDoc(nodes, header) {
  // header: { selector, name } or a list of them (first match per selector wins, in order).
  const headers = header ? (Array.isArray(header) ? header : [header]) : [];
  const elFor = (h) => ({ textContent: h.name, getAttribute: () => null });
  return {
    querySelectorAll: (sel) =>
      sel.includes('data-pre-plain-text') ? nodes : headers.filter((h) => h.selector === sel).map(elFor),
    querySelector: (sel) => {
      const h = headers.find((x) => x.selector === sel);
      return h ? elFor(h) : null;
    },
  };
}

test('reads direction from message-in/out classes', () => {
  const doc = fakeDoc([
    fakeNode({ pre: '[10:00, 12/5/2026] Ana: ', text: 'hi', rowClass: 'message-in' }),
    fakeNode({ pre: '[10:03, 12/5/2026] You: ', text: 'hey!', rowClass: 'message-out' }),
  ]);
  const { messages, unparsedTimestamps } = lib.parseMessages(doc, 'en-US');
  assert.deepEqual([...messages.map((m) => m.direction)], ['in', 'out']);
  assert.equal(unparsedTimestamps, 0);
});
test('falls back to data-id when the classes are gone', () => {
  const doc = fakeDoc([
    fakeNode({ pre: '[10:00, 12/5/2026] Ana: ', text: 'hi', dataId: 'false_123@c.us_ABC' }),
    fakeNode({ pre: '[10:03, 12/5/2026] You: ', text: 'hey', dataId: 'true_123@c.us_DEF' }),
  ]);
  assert.deepEqual([...lib.parseMessages(doc, 'en-US').messages.map((m) => m.direction)], ['in', 'out']);
});
test('skips media messages without text, counts bad timestamps', () => {
  const doc = fakeDoc([
    fakeNode({ pre: '[10:00, 12/5/2026] Ana: ', text: '', rowClass: 'message-in' }),
    fakeNode({ pre: '[weird]', text: 'hello', rowClass: 'message-in' }),
  ]);
  const r = lib.parseMessages(doc, 'en-US');
  assert.equal(r.messages.length, 1);
  assert.equal(r.unparsedTimestamps, 1);
});
test('finds the chat name via a fallback header selector', () => {
  const doc = fakeDoc([], { selector: '#main header span[dir="auto"]', name: 'Ana' });
  assert.equal(lib.getOpenChatName(doc).name, 'Ana');
});

test('their side: stress, warmth, requests, their reply time', () => {
  const m = (direction, min, text) => ({ direction, ts: t0 + min * 60_000, text, key: String(min) });
  const msgs = [
    m('out', 0, 'hey, free tonight?'),
    m('in', 30, 'why didnt you answer?? need you to call me asap'),
    m('out', 40, 'sorry, busy'),
    m('in', 100, 'can you send me the file please'),
    m('out', 110, 'ok'),
    m('in', 120, 'thanks, love you haha'),
  ];
  const s = lib.computeSignals(msgs, null);
  assert.equal(s.theirStress, 0.33);
  assert.equal(s.theirRequests, 0.67);
  assert.equal(s.theirWarmth, 0.33);
  assert.equal(s.theirReplyMin, 30);
});
test('sender name from the message prefix', () => {
  assert.equal(lib.senderOf('[10:00, 12/5/2026] Ana Petrova: '), 'Ana Petrova');
  assert.equal(lib.senderOf('garbage'), null);
});
test('a chat with two different senders is a group', () => {
  const doc = fakeDoc([
    fakeNode({ pre: '[10:00, 12/5/2026] Ana: ', text: 'hi', rowClass: 'message-in' }),
    fakeNode({ pre: '[10:01, 12/5/2026] Besart: ', text: 'yo', rowClass: 'message-in' }),
  ]);
  assert.equal(lib.parseMessages(doc, 'en-US').isGroup, true);
});

test('the "last seen" status line is never taken as the name', () => {
  const doc = fakeDoc([], [
    { selector: '#main header span[title]', name: 'last seen today at 15:20' },
    { selector: '#main header span[dir="auto"]', name: 'Ana' },
  ]);
  assert.equal(lib.getOpenChatName(doc).name, 'Ana');
});
test('date dividers: today, yesterday, weekday, dd/mm/yyyy', () => {
  const now = new Date(2026, 11, 5, 15, 30).getTime(); // Saturday
  const mid = (y, m, d) => new Date(y, m - 1, d).getTime();
  assert.equal(lib.parseDividerDate('TODAY', now, 'en-GB'), mid(2026, 12, 5));
  assert.equal(lib.parseDividerDate('Yesterday', now, 'en-GB'), mid(2026, 12, 4));
  assert.equal(lib.parseDividerDate('MONDAY', now, 'en-GB'), mid(2026, 11, 30));
  assert.equal(lib.parseDividerDate('28/11/2026', now, 'en-GB'), mid(2026, 11, 28));
  assert.equal(lib.parseDividerDate('hey how are you doing today', now, 'en-GB'), null);
});

test('same-minute replies never give a 0x reply ratio', () => {
  const fast = [
    { direction: 'in', ts: t0, text: 'hey' },
    { direction: 'out', ts: t0, text: 'hii' }, // same minute
    { direction: 'in', ts: t0 + min, text: 'free later?' },
    { direction: 'out', ts: t0 + min, text: 'yes!' },
  ];
  const s = lib.computeSignals(fast, 10);
  assert.ok(s.replySpeedRatio > 0, `ratio ${s.replySpeedRatio}`);
  assert.equal(s.replySpeedRatio, 0.2); // clamped: much faster than usual, not zero
  assert.equal(s.medianReplyMin, 0.5);
  assert.equal(lib.computeSignals(fast, 0).replySpeedRatio, 1); // baseline also same-minute -> as usual
});
test('no replies from you -> medianReplyMin null, not a fake 60', () => {
  assert.equal(lib.computeSignals([{ direction: 'in', ts: t0, text: 'hi' }], null).medianReplyMin, null);
});

test('invite: newest unanswered invite is found', () => {
  const now = t0 + 60 * min;
  const msgs = [
    { direction: 'out', ts: t0, text: 'how was your day' },
    { direction: 'in', ts: t0 + 10 * min, text: 'good! wanna grab dinner friday at 7?' },
    { direction: 'in', ts: t0 + 11 * min, text: 'no pressure' },
  ];
  const inv = lib.findPendingInvite(msgs, now);
  assert.ok(inv);
  assert.match(inv.text, /dinner friday/);
});
test('invite: ignored once you replied, if old, or a cancellation', () => {
  const now = t0 + 60 * min;
  assert.equal(lib.findPendingInvite([{ direction: 'in', ts: t0, text: 'are you free tonight?' }, { direction: 'out', ts: t0 + min, text: 'yes!' }], now), null);
  assert.equal(lib.findPendingInvite([{ direction: 'in', ts: now - 30 * 3_600_000, text: 'are you free tonight?' }], now), null);
  assert.equal(lib.findPendingInvite([{ direction: 'in', ts: t0, text: "sorry can't make it to dinner" }], now), null);
  assert.equal(lib.findPendingInvite([{ direction: 'in', ts: t0, text: 'did you see the email?' }], now), null);
});

test('several invites in a row are answered together; same-minute messages get different keys', () => {
  const now = t0 + 60 * min;
  const msgs = [
    { direction: 'out', ts: t0 - min, text: 'hey' },
    { direction: 'in', ts: t0, text: 'Wanna hang out lter today?' },
    { direction: 'in', ts: t0 + 10_000, text: 'Wanna hang out today at 9pm?' },
    { direction: 'in', ts: t0 + 20_000, text: 'ok whatever' },
    { direction: 'in', ts: t0 + 30_000, text: 'Do you wanna hang out sunday at 3 pm?' },
  ];
  const all = lib.findPendingInvites(msgs, now);
  assert.deepEqual([...all.map((m) => m.text)], ['Wanna hang out lter today?', 'Wanna hang out today at 9pm?', 'Do you wanna hang out sunday at 3 pm?']);
  const keys = new Set(all.map((m) => lib.inviteKey('Ana', m)));
  assert.equal(keys.size, 3);
  assert.equal(lib.findPendingInvite(msgs, now).text, 'Do you wanna hang out sunday at 3 pm?');
  assert.equal(lib.findPendingInvites([...msgs, { direction: 'out', ts: t0 + min, text: 'sure!' }], now).length, 0);
});
test('the chat-list preview and the open chat give the same key', () => {
  const m = { ts: t0 + 15_000, text: 'Wanna hang out today at 9pm?' };
  assert.equal(lib.inviteKey('Ana', m), lib.inviteKey('Ana', { ts: t0 + 59_000, text: 'wanna hang out today at 9pm' }));
});
test('youRepliedSince: only your messages from that minute on', () => {
  const msgs = [
    { direction: 'out', ts: t0 - 5 * min, text: 'hey' },
    { direction: 'in', ts: t0, text: 'drinks tonight?' },
  ];
  assert.equal(lib.youRepliedSince(msgs, t0), false);
  assert.equal(lib.youRepliedSince([...msgs, { direction: 'out', ts: t0 + 2 * min, text: 'sure' }], t0), true);
  // Fast tests in one minute: your reply to the first invite doesn't answer the second one.
  const same = [
    { direction: 'in', ts: t0, text: 'drinks tonight?' },
    { direction: 'out', ts: t0, text: 'Sorry, I’m busy tonight' },
    { direction: 'in', ts: t0, text: 'wanna hang out tonight at 9pm?' },
  ];
  assert.equal(lib.youRepliedSince(same, t0), false);
  assert.equal(lib.youRepliedSince([...same, { direction: 'out', ts: t0, text: 'no sorry' }], t0), true);
});

console.log('chat list (invites in chats you have not opened)');
// A tiny stand-in for WhatsApp's list markup: enough selectors for readChatList.
function el(tag, attrs = {}, kids = [], text) {
  const node = { tag, attrs, children: kids };
  node.getAttribute = (k) => (k in attrs ? attrs[k] : null);
  Object.defineProperty(node, 'textContent', { get: () => (text !== undefined ? text : kids.map((k) => k.textContent).join('')) });
  const all = () => kids.flatMap((k) => [k, ...k.all()]);
  node.all = all;
  const one = (n, sel) => {
    const m = /^([a-z]*)(?:\[([\w-]+)(?:([*^]?=)"([^"]*)")?\])?$/.exec(sel.trim());
    if (!m) throw new Error(`fake DOM: unsupported selector ${sel}`);
    const [, t, a, op, v] = m;
    if (t && n.tag !== t) return false;
    if (!a) return true;
    const val = n.getAttribute(a);
    if (val === null) return false;
    return !op || (op === '=' ? val === v : op === '*=' ? val.includes(v) : val.startsWith(v));
  };
  node.querySelectorAll = (sel) => all().filter((n) => sel.split(',').some((part) => one(n, part)));
  node.querySelector = (sel) => node.querySelectorAll(sel)[0] || null;
  return node;
}
const listRow = (name, preview, time, { unread = 0, group = false, mine = false } = {}) =>
  el('div', { role: 'listitem' }, [
    el('div', {}, [el('span', { title: name, dir: 'auto' }, [], name), el('div', {}, [], time)]),
    el('div', {}, [
      ...(mine ? [el('span', { 'data-icon': 'status-dblcheck' }, [], '')] : []),
      ...(group ? [el('span', { dir: 'auto' }, [], 'Ana'), el('span', {}, [], ':')] : []),
      el('span', { title: preview, dir: 'ltr' }, [], preview),
      ...(unread ? [el('span', { 'aria-label': `${unread} unread message` }, [], String(unread))] : []),
    ]),
  ]);
const evening = at(2026, 12, 5, 20, 0);
const listDoc = (rows) => {
  const pane = el('div', { id: 'pane-side' }, rows);
  return { querySelector: (sel) => (sel === '#pane-side' ? pane : null) };
};

test('list times: 24h, 12h, midnight; "Yesterday" and future times are ignored', () => {
  assert.equal(lib.parseListTime('19:42', evening), at(2026, 12, 5, 19, 42));
  assert.equal(lib.parseListTime('7:42 PM', evening), at(2026, 12, 5, 19, 42));
  assert.equal(lib.parseListTime('12:05 a.m.', evening), at(2026, 12, 5, 0, 5));
  assert.equal(lib.parseListTime('Yesterday', evening), null);
  assert.equal(lib.parseListTime('23:30', evening), null);
});
test('reads name, preview, time, unread, group and your own last message', () => {
  const rows = lib.readChatList(
    listDoc([
      listRow('Ana', 'wanna grab dinner tonight at 8?', '19:42', { unread: 1 }),
      listRow('Uni friends', 'drinks tonight?', '19:00', { unread: 3, group: true }),
      listRow('Dorant', "let's meet at 7", '18:00', { mine: true }),
    ]),
    evening
  );
  assert.equal(rows.length, 3);
  assert.deepEqual({ ...rows[0] }, { name: 'Ana', preview: 'wanna grab dinner tonight at 8?', ts: at(2026, 12, 5, 19, 42), unread: true, group: false, outgoing: false });
  assert.equal(rows[1].group, true);
  assert.equal(rows[2].outgoing, true);
  assert.equal(rows[2].unread, false);
});
test('only unread 1:1 invites from today count', () => {
  const rows = lib.readChatList(
    listDoc([
      listRow('Ana', 'wanna grab dinner tonight at 8?', '7:42 PM', { unread: 1 }),
      listRow('Besart', 'are you free tomorrow?', 'Yesterday', { unread: 1 }),
      listRow('Uni friends', 'drinks tonight?', '19:00', { unread: 3, group: true }),
      listRow('Dorant', "let's meet at 7", '18:00', { mine: true }),
      listRow('Petar', 'did you see the email?', '19:30', { unread: 2 }),
      listRow('Shpresa', 'coffee later?', '19:50'),
    ]),
    evening
  );
  const inv = lib.listInvites(rows, evening);
  assert.deepEqual([...inv.map((i) => i.chatName)], ['Ana']);
  assert.equal(inv[0].ts, at(2026, 12, 5, 19, 42));
});
test('no chat list on the page -> nothing', () => assert.equal(lib.readChatList({ querySelector: () => null }).length, 0));

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
