/**
 * Queued approvals — propose now, decide once.
 *
 * Borrowed from OpenJarvis's `tools/approval_store.py`: a *pending actions*
 * table separate from permission memory. Their design answers a problem the
 * foreground confirm cannot: when an agent proposes three things in one
 * sentence, three modal dialogs in a row is not one decision, it is a toll
 * booth — and the owner learns to click through it.
 *
 * Jenni's version is deliberately smaller than OpenJarvis's SQLite store, and
 * two things are non-negotiable:
 *
 *   1. **Tainted turns are never queued.** If the proposal was shaped by
 *      content from mail, calendar, GitHub or an agent, it must be confirmed in
 *      front of the content that suggested it, not later from a list with the
 *      context stripped away. `queueable()` enforces that.
 *   2. **A queued item expires.** A draft proposed on Monday and approved on
 *      Friday is a draft about a stale world. 24 hours, then it is gone.
 *
 * Pure functions; the caller persists the list and runs the handlers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_PENDING = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ITEMS = 12;
  const TTL_MS = 24 * 60 * 60 * 1000;
  const MAX_PER_TURN = 3;

  /** Tools whose approval is still meaningful when given later, in a batch. */
  const QUEUEABLE = new Set(['gmail_draft', 'make_document', 'remember', 'add_task']);

  /** Tools that change the outside world: these are never batched. */
  const NEVER_QUEUE = new Set(['delegate_nevermind', 'calendar_create_event', 'forget', 'correct_memory', 'complete_task']);

  function queueable(name, turn) {
    if (!QUEUEABLE.has(name)) return false;
    if (NEVER_QUEUE.has(name)) return false;
    if (turn && turn.tainted) return false;
    return true;
  }

  const id = (now) => 'p' + (now || Date.now()).toString(36) + Math.random().toString(36).slice(2, 6);

  /**
   * Add one proposal. Never mutates the input list.
   * @returns {{list: object[], item: object|null}} item is null when it was refused
   */
  function add(list, { name, args, preview, turn, now }) {
    const t = now || Date.now();
    const items = prune(list, t);
    if (!queueable(name, turn)) return { list: items, item: null };
    if (items.some((x) => x.name === name && JSON.stringify(x.args) === JSON.stringify(args))) {
      return { list: items, item: items.find((x) => x.name === name && JSON.stringify(x.args) === JSON.stringify(args)) };
    }
    if (items.length >= MAX_ITEMS) {
      // Drop the oldest so a long session cannot grow without bound.
      items.pop();
    }
    const item = {
      id: id(t),
      name,
      args: args || {},
      preview: String(preview || name).slice(0, 160),
      created: t,
      expires: t + TTL_MS,
      status: 'pending'
    };
    return { list: [item].concat(items), item };
  }

  /* `expires` is derived from `created` when it is missing, so a list written
     by an older build (or a half-written entry) cannot silently vanish. */
  const expiryOf = (item) => item.expires || ((item.created || 0) + TTL_MS);
  const prune = (list, now) => (list || [])
    .filter((x) => x && x.status === 'pending' && expiryOf(x) > (now || Date.now()))
    .slice(0, MAX_ITEMS);

  const pending = (list, now) => prune(list, now);

  const find = (list, itemId, now) => prune(list, now).find((x) => x.id === itemId) || null;

  /** Remove an item after a decision; the caller then runs or drops it. */
  function resolve(list, itemId) {
    return (list || []).filter((x) => x && x.id !== itemId);
  }

  function clear(list) {
    return (list || []).slice(0, 0);
  }

  /** A batch is capped so "approve all" stays a decision and not a sweep. */
  function canBatch(list, now) {
    const items = prune(list, now);
    return { ok: items.length > 0 && items.length <= MAX_PER_TURN, count: items.length };
  }

  /**
   * One line per item for the assistant to say while it waits.
   * "3 kaam aapke intezaar me — Intezaar tab me."
   */
  function summary(list, now) {
    const n = prune(list, now).length;
    if (!n) return '';
    if (n === 1) return '1 kaam aapke intezaar me hai — Intezaar tab me.';
    return n + ' kaam aapke intezaar me hain — Intezaar tab me.';
  }

  /** What the model is told instead of a refusal it did not really get. */
  const TOOL_MESSAGE = JSON.stringify({
    queued: true,
    note: 'This action needs the owner\'s approval and has been queued for review. Tell them in one short line that it is waiting in the Intezaar tab; do not claim it is done.'
  });

  return { queueable, add, prune, pending, find, resolve, clear, canBatch, summary, TOOL_MESSAGE, MAX_ITEMS, MAX_PER_TURN, TTL_MS, QUEUEABLE, NEVER_QUEUE };
});
