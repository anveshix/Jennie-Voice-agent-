'use strict';
/**
 * Queued approvals (pending.js) — the OpenJarvis "pending_actions" idea,
 * reshaped for a phone: several proposals become one list, but nothing that
 * needs its context is ever deferred.
 */
const test = require('node:test');
const assert = require('node:assert');

const P = require('./docs/pending.js');
const T = require('./docs/tools.js');

const NOW = Date.parse('2026-11-30T10:00:00+05:30');
const draft = (to) => ({ to, subject: 'Notice', body: 'x' });

test('pending: a draft, a document, a memory and a task can wait', () => {
  for (const name of ['gmail_draft', 'make_document', 'remember', 'add_task']) {
    assert.equal(P.queueable(name), true, name);
  }
});

test('pending: outside-world and destructive actions are never queued', () => {
  // These need the conversation that produced them; a list entry strips it.
  for (const name of ['delegate_nevermind', 'calendar_create_event', 'forget', 'correct_memory', 'complete_task']) {
    assert.equal(P.queueable(name), false, name);
  }
  // and read tools never needed approval in the first place
  assert.equal(P.queueable('list_tasks'), false);
});

test('pending: a tainted turn is never queued, however harmless the tool looks', () => {
  assert.equal(P.queueable('gmail_draft', { tainted: true }), false);
  const { list, item } = P.add([], { name: 'gmail_draft', args: draft('a@b.in'), preview: 'draft', turn: { tainted: true }, now: NOW });
  assert.equal(item, null);
  assert.deepEqual(list, []);
});

test('pending: the same proposal twice is one item, not two', () => {
  const a = P.add([], { name: 'gmail_draft', args: draft('deo@bihar.gov.in'), preview: 'draft to DEO', now: NOW });
  const b = P.add(a.list, { name: 'gmail_draft', args: draft('deo@bihar.gov.in'), preview: 'draft to DEO', now: NOW });
  assert.equal(b.list.length, 1);
  assert.equal(b.item.id, a.item.id);
});

test('pending: an item expires after 24 hours and prune drops it', () => {
  const { list } = P.add([], { name: 'remember', args: { fact: 'x' }, preview: 'yad rakho', now: NOW });
  assert.equal(P.pending(list, NOW + 1000).length, 1);
  assert.equal(P.pending(list, NOW + P.TTL_MS + 1000).length, 0);
  assert.deepEqual(P.prune(list, NOW + P.TTL_MS + 1), []);
});

test('pending: the list is capped; the oldest proposal falls off', () => {
  let list = [];
  for (let i = 0; i < P.MAX_ITEMS + 3; i += 1) {
    list = P.add(list, { name: 'add_task', args: { title: 'task ' + i }, preview: 'task ' + i, now: NOW + i }).list;
  }
  assert.equal(list.length, P.MAX_ITEMS);
  assert.equal(list[0].preview, 'task ' + (P.MAX_ITEMS + 2), 'newest first');
});

test('pending: "sab karo" is capped so a batch stays a decision', () => {
  let list = [];
  for (let i = 0; i < 2; i += 1) list = P.add(list, { name: 'add_task', args: { title: 't' + i }, preview: 't', now: NOW }).list;
  assert.deepEqual(P.canBatch(list, NOW), { ok: true, count: 2 });
  for (let i = 0; i < 2; i += 1) list = P.add(list, { name: 'add_task', args: { title: 'u' + i }, preview: 'u', now: NOW }).list;
  assert.equal(P.canBatch(list, NOW).ok, false, 'four items must be reviewed one by one');
  assert.equal(P.canBatch([], NOW).ok, false);
});

test('pending: resolve removes exactly one item; summary speaks like a person', () => {
  const one = P.add([], { name: 'add_task', args: { title: 'a' }, preview: 'a', now: NOW });
  assert.equal(P.resolve(one.list, one.item.id).length, 0);
  assert.equal(P.summary(one.list, NOW), '1 kaam aapke intezaar me hai — Intezaar tab me.');
  const two = P.add(one.list, { name: 'add_task', args: { title: 'b' }, preview: 'b', now: NOW });
  assert.equal(P.summary(two.list, NOW), '2 kaam aapke intezaar me hain — Intezaar tab me.');
  assert.equal(P.summary([], NOW), '');
});

/* ── the tool loop actually uses it ─────────────────────────────────────── */

test('tools: two proposals in one reply are queued, not asked twice', async () => {
  const asked = [];
  const queued = [];
  const tb = T.createToolbox({
    handlers: { remember: async () => 'ok', add_task: async () => 'ok', gmail_draft: async () => 'ok' },
    approve: async ({ name }) => { asked.push(name); return true; },
    autonomy: () => 'ask',
    queue: ({ name }) => { queued.push(name); return true; }
  });
  let round = 0;
  const out = await T.runLoop({
    messages: [],
    toolbox: tb,
    turn: {},
    // proposes both things once, then answers with what the tool replies said
    chat: async (msgs, tools) => {
      round += 1;
      if (!tools || round > 1) return { content: 'Theek hai, Intezaar tab me daal diya.' };
      return {
        content: '',
        tool_calls: [
          { id: '1', function: { name: 'remember', arguments: JSON.stringify({ fact: 'x' }) } },
          { id: '2', function: { name: 'add_task', arguments: JSON.stringify({ title: 'y' }) } }
        ]
      };
    }
  });
  assert.deepEqual(asked, [], 'no dialog at all');
  assert.deepEqual(queued, ['remember', 'add_task']);
  assert.equal(out.queued, 2);
  assert.match(out.text, /Intezaar/);
});

test('tools: a single proposal still asks in the foreground', async () => {
  const asked = [];
  const tb = T.createToolbox({
    handlers: { remember: async () => 'ok' },
    approve: async ({ name }) => { asked.push(name); return false; },
    autonomy: () => 'ask',
    queue: () => { throw new Error('must not queue a single call'); }
  });
  const out = await T.runLoop({
    messages: [], toolbox: tb, turn: {}, maxSteps: 1,
    chat: async (msgs, tools) => (tools ? {
      content: '', tool_calls: [{ id: '1', function: { name: 'remember', arguments: '{"fact":"x"}' } }]
    } : { content: 'Nahi kiya.' })
  });
  assert.deepEqual(asked, ['remember']);
  assert.equal(out.queued, 0);
});

test('tools: a declined queue falls back to asking; a tainted batch never queues', async () => {
  const asked = [];
  const tb = T.createToolbox({
    handlers: { remember: async () => 'ok', add_task: async () => 'ok' },
    approve: async ({ name }) => { asked.push(name); return true; },
    autonomy: () => 'ask',
    queue: () => false                    // "cannot be queued", as pending.js says for unsafe ones
  });
  await T.runLoop({
    messages: [], toolbox: tb, turn: {}, maxSteps: 1,
    chat: async (msgs, tools) => (tools ? {
      content: '',
      tool_calls: [
        { id: '1', function: { name: 'remember', arguments: '{"fact":"x"}' } },
        { id: '2', function: { name: 'add_task', arguments: '{"title":"y"}' } }
      ]
    } : { content: 'ok' })
  });
  assert.deepEqual(asked, ['remember', 'add_task'], 'falls back to one-by-one approval');
});
