'use strict';
/**
 * Work after the answer.
 *
 * The roadmap called this "latency", but the measurement says memory work costs
 * 0.05 ms — so these tests are about the rules that actually matter: never
 * during a turn, never from a tainted turn, order preserved, caps respected.
 */
const test = require('node:test');
const assert = require('node:assert');

const I = require('./docs/idle.js');

/** A scheduler a test controls by hand. */
function manual() {
  const pending = [];
  const schedule = (fn) => pending.push(fn);
  return { schedule, pending, fire: () => { const all = pending.splice(0); all.forEach((fn) => fn()); } };
}

test('idle: a queued job does not run until the scheduler says so', () => {
  const m = manual();
  const seen = [];
  const q = I.createQueue({ schedule: m.schedule });
  q.add('facts', () => seen.push('fact'));
  assert.deepEqual(seen, [], 'queued, not run');
  m.fire();
  assert.deepEqual(seen, ['fact']);
});

test('idle: nothing runs while a turn is in progress or she is speaking', () => {
  const m = manual();
  let busy = true;
  const seen = [];
  const q = I.createQueue({ schedule: m.schedule, busy: () => busy });
  q.add('facts', () => seen.push('fact'));
  m.fire();
  assert.deepEqual(seen, [], 'held while busy');
  assert.equal(q.stats().skippedBusy, 1);
  assert.equal(q.size(), 1, 'still queued, not dropped');

  busy = false;
  q.poke();
  m.fire();
  assert.deepEqual(seen, ['fact'], 'runs once the turn is over');
});

test('idle: a tainted turn is refused outright, not deferred', () => {
  // A fact pulled from a reply shaped by mail/calendar/GitHub content is
  // attacker-shaped text going into long-term memory. Delaying that is not
  // safer than doing it — it is just later.
  const m = manual();
  const q = I.createQueue({ schedule: m.schedule });
  assert.equal(q.add('facts', () => { throw new Error('must never run'); }, { tainted: true }), false);
  assert.equal(q.size(), 0);
  assert.equal(q.stats().dropped, 1);
  m.fire();
});

test('idle: order is preserved within a kind, and facts outrank compaction', () => {
  const m = manual();
  const seen = [];
  const q = I.createQueue({ schedule: m.schedule });
  q.add('compact', () => seen.push('compact'));
  q.add('skill', () => seen.push('skill'));
  q.add('facts', () => seen.push('facts-1'));
  q.add('facts', () => seen.push('facts-2'));
  m.fire();
  // facts before everything else, and the two facts keep their own order —
  // observe() must run before compact(), which decides what to keep based on
  // what was just learned.
  assert.deepEqual(seen, ['facts-1', 'facts-2', 'skill', 'compact']);
});

test('idle: one idle slice takes a few jobs, leaves the rest armed', () => {
  const m = manual();
  const seen = [];
  const q = I.createQueue({ schedule: m.schedule, maxPerRun: 2 });
  for (let i = 0; i < 5; i += 1) q.add('facts', () => seen.push(i));
  m.fire();
  assert.equal(seen.length, 2, 'bounded per slice so a burst cannot jank the UI');
  assert.equal(q.size(), 3);
  m.fire();
  assert.equal(seen.length, 4);
});

test('idle: a throwing job does not take the queue down with it', () => {
  const m = manual();
  const seen = [];
  const q = I.createQueue({ schedule: m.schedule });
  q.add('facts', () => { throw new Error('boom'); });
  q.add('facts', () => seen.push('after'));
  m.fire();
  assert.deepEqual(seen, ['after']);
  assert.equal(q.stats().errors, 1);
});

test('idle: the queue is capped so a long session cannot pile up', () => {
  const m = manual();
  const q = I.createQueue({ schedule: m.schedule, maxJobs: 3 });
  for (let i = 0; i < 10; i += 1) q.add('facts', () => {});
  assert.equal(q.size(), 3);
  assert.equal(q.stats().dropped, 7);
});

test('idle: flush() runs without waiting for an idle window (pagehide path)', () => {
  const m = manual();
  const seen = [];
  const q = I.createQueue({ schedule: m.schedule });
  q.add('facts', () => seen.push('fact'));
  q.flush();
  assert.deepEqual(seen, ['fact']);
});

/* ── the browser scheduler ──────────────────────────────────────────────── */

test('scheduler: requestIdleCallback is used when the browser has it', () => {
  const armed = [];
  const win = {
    requestIdleCallback: (fn) => { armed.push(fn); return armed.length; },
    cancelIdleCallback: () => {}
  };
  let ran = 0;
  I.browserSchedule(win, () => { ran += 1; });
  assert.equal(armed.length, 1, 'the idle callback is armed');
  armed[0]();
  assert.equal(ran, 1);
});

test('scheduler: a backed-up idle callback still runs on the timeout', () => {
  // Chrome can postpone an idle callback for many seconds on a busy page, and
  // a fact that is never written is a bug. The timeout is the guarantee.
  const win = { requestIdleCallback: () => 1, cancelIdleCallback: () => {} };
  let ran = 0;
  I.browserSchedule(win, () => { ran += 1; }, 5);
  return new Promise((resolve) => setTimeout(() => {
    assert.equal(ran, 1, 'ran on the timer, without the idle callback ever firing');
    resolve();
  }, 40));
});

test('scheduler: without requestIdleCallback it degrades to a timeout, not a crash', () => {
  let ran = 0;
  I.browserSchedule({}, () => { ran += 1; }, 5);
  return new Promise((resolve) => setTimeout(() => {
    assert.equal(ran, 1);
    resolve();
  }, 40));
});
