'use strict';
/**
 * Silence handling. The interesting cases are the ones where being *too*
 * responsive is the bug: a slow answer must never get a "sir?" spoken over it.
 */
const test = require('node:test');
const assert = require('node:assert');

const S = require('./docs/silence.js');

/* ── the ladder ─────────────────────────────────────────────────────────── */

test('silence: the first five seconds are patient', () => {
  assert.equal(S.decide({ silentMs: 0 }).action, 'wait');
  assert.equal(S.decide({ silentMs: 4999 }).action, 'wait');
  assert.equal(S.decide({ silentMs: 5000 }).action, 'hmm');
});

test('silence: "hmm" is said once, never twice', () => {
  assert.equal(S.decide({ silentMs: 6000, hmmed: true }).action, 'wait');
  assert.equal(S.decide({ silentMs: 12000, hmmed: true }).action, 'nudge');
});

test('silence: after 12 s she asks, but only twice', () => {
  assert.equal(S.decide({ silentMs: 12000, nudges: 0 }).action, 'nudge');
  assert.equal(S.decide({ silentMs: 15000, nudges: 1 }).action, 'nudge');
  // A third question would be nagging; close the mic instead.
  assert.equal(S.decide({ silentMs: 16000, nudges: 2 }).action, 'rest');
});

test('silence: at 25 s the mic closes and she says so', () => {
  const v = S.decide({ silentMs: 25000, nudges: 0 });
  assert.equal(v.action, 'rest');
  assert.match(v.say, /mic band/);
});

test('silence: a working turn or her own voice is never interrupted', () => {
  // The bug this prevents: a 20-second model call gets a "sir?" on top.
  for (const opts of [{ busy: true }, { speaking: true }]) {
    assert.deepEqual(S.decide({ silentMs: 30000, nudges: 0, ...opts }), { action: 'wait', say: '' });
  }
});

test('silence: the lines are short enough to speak without stealing attention', () => {
  Object.values(S.LINES).forEach((line) => assert.ok(line.length <= 70, line));
  assert.match(S.LINES.nudge, /boliye/);
});

/* ── noise vs speech ────────────────────────────────────────────────────── */

test('classify: a real request is a request', () => {
  assert.equal(S.classify('aaj ka briefing sunao').meaningful, true);
  assert.equal(S.classify('नोटिस लिखो').meaningful, true);
  assert.equal(S.classify('नोटिस बनाओ').meaningful, true);       // 12 chars, Devanagari
});

test('classify: fillers reset the timer but never reach the model', () => {
  for (const word of ['hm', 'hmm', 'haan', 'ji', 'हाँ', 'हम्म', 'ok']) {
    const v = S.classify(word);
    assert.equal(v.meaningful, false, word);
    assert.equal(v.resetTimer, true, word);
  }
});

test('classify: a cough or an empty transcript is neither', () => {
  assert.deepEqual(S.classify(''), { meaningful: false, resetTimer: false });
  assert.deepEqual(S.classify('   ...  '), { meaningful: false, resetTimer: false });
  assert.equal(S.classify('ha').meaningful, false);        // one syllable of Latin noise
  assert.equal(S.classify('हं').meaningful, true);          // Devanagari "हं" is real speech
});

/* ── the watcher, on a fake clock ───────────────────────────────────────── */

test('watcher: walks hmm → nudge → nudge → rest on a fake clock', () => {
  let t = 1_000_000;
  const seen = [];
  const w = S.createWatcher({ now: () => t, onEvent: (e) => seen.push(e.action) }).start();
  t += 5000; assert.equal(w.tick(), 'hmm');
  t += 7000; assert.equal(w.tick(), 'nudge');
  t += 3000; assert.equal(w.tick(), 'nudge');
  t += 4000; assert.equal(w.tick(), 'rest');
  assert.deepEqual(seen, ['hmm', 'nudge', 'nudge', 'rest']);
  assert.equal(w.state().armed, false, 'rest disarms it — no more nagging');
});

test('watcher: any speech resets the whole ladder', () => {
  let t = 0;
  const w = S.createWatcher({ now: () => t }).start();
  t = 6000; assert.equal(w.tick(), 'hmm');
  t = 13000; assert.equal(w.tick(), 'nudge');
  w.speech();                                    // the owner started talking, at t=13000
  t = 14000; assert.equal(w.tick(), 'wait');     // patient again, hmm not yet due
  t = 17000; assert.equal(w.tick(), 'wait');     // 4 s: still inside the polite window
  t = 18000; assert.equal(w.tick(), 'hmm');      // 5 s after speech: "hmm" is allowed once more
  assert.equal(w.state().nudges, 0, 'and the nudge count starts over');
});

test('watcher: a busy turn holds the ladder, then it resumes from the same place', () => {
  let t = 0;
  const seen = [];
  const w = S.createWatcher({ now: () => t, onEvent: (e) => seen.push(e.action) }).start();
  t = 20000; w.setBusy(true);                    // a long model call starts
  t = 40000; assert.equal(w.tick(), 'wait');     // no "sir?" spoken over the top
  t = 90000; assert.equal(w.tick(), 'wait');     // still busy: 90 s, and still nothing said
  w.setBusy(false);
  w.setSpeaking(true);                           // the answer is being read out
  t = 95000; assert.equal(w.tick(), 'wait');     // never talk over her own sentence
  w.setSpeaking(false);                          // she finishes — now the owner's turn
  // The clock restarts here, because *this* is the moment there is something
  // to answer. 4 s later still nothing, 6 s later a soft "hmm".
  t = 97000; assert.equal(w.tick(), 'wait');
  t = 101000; assert.equal(w.tick(), 'hmm');
  assert.deepEqual(seen, ['hmm'], 'a 90-second turn produced exactly one soft sound');
});

test('watcher: speaking a nudge does not reset the ladder into an endless loop', () => {
  // The real bug this encodes: her own "hmm" goes out through the same speaker
  // path as an answer, which fires setSpeaking(false) → speech() → clock reset.
  // The ladder then nudges forever and never rests. restore() puts the real
  // quiet duration back.
  let t = 0;
  const w = S.createWatcher({ now: () => t }).start();
  t = 6000;
  assert.equal(w.tick(), 'hmm');
  const quietFor = w.idleMs();                  // 6000 ms, captured before speaking
  w.setSpeaking(true);
  t = 6500; w.setSpeaking(false);               // the "hmm" clip finished
  assert.equal(w.state().silentMs, 0, 'speaking reset the clock');
  w.restore(quietFor);                          // …so put the truth back
  t = 7000;
  // restore() ran at 6500 with 6000 ms quiet, so at 7000 the owner has been
  // quiet for 6500 ms of real silence — the clip's 500 ms is not counted.
  assert.equal(w.state().silentMs, 6500);
  t = 13000; assert.equal(w.tick(), 'nudge');   // on schedule, not reset to 0
  t = 26000; assert.equal(w.tick(), 'rest');
});

test('watcher: an unarmed watcher never fires — silence only matters while listening', () => {
  let t = 0;
  const w = S.createWatcher({ now: () => t });
  t = 60000;
  assert.equal(w.tick(), 'wait');
  assert.equal(w.state().armed, false);
});

test('echo: her own words coming back are ignored; a short real reply is not', () => {
  const S = require('./docs/silence.js');
  const spoken = [{ text: 'Haan sir, ready hoon. Aap kaam boliye, main kar dungi.', endedAt: 10000 }];
  assert.equal(S.isEcho('haan sir ready hoon', spoken, 10800), true, 'tail of her greeting');
  assert.equal(S.isEcho('haan sir', spoken, 11500), true);
  assert.equal(S.isEcho('kal ka circular dikhao', spoken, 11500), false, 'new words are the owner');
  assert.equal(S.isEcho('kaam boliye', spoken, 16000), false, 'late and short: treat as the owner talking');
  assert.equal(S.isEcho('haan sir ready hoon aap kaam boliye main kar dungi', spoken, 16000), true, 'late but a near-complete copy');
  assert.equal(S.isEcho('haan sir', [{ text: 'Ji sir', endedAt: 1 }], 99999), false, 'old speech does not matter');
  assert.equal(S.isEcho('', spoken, 10500), false);
});
