/**
 * Silence, and what it means.
 *
 * A voice assistant that says nothing when the owner says nothing feels
 * *broken*, not patient: the mic is open, the screen says "Sun rahi hoon…",
 * and nothing ever happens. Measured on a phone, "nothing ever happens" is
 * exactly what 16 seconds of quiet feels like.
 *
 * But the opposite mistake is worse. If she says "sir?" after every pause, the
 * app becomes a needy thing that interrupts thinking — and a school principal
 * thinking about a notice is silent for ten seconds at a time *on purpose*.
 *
 * So silence is graded, and the level is what she responds to:
 *
 *   1. **Hmm** (5 s) — a soft acknowledgement, not a question. Cheap, spoken
 *      once, and it proves the app is alive. Never repeats.
 *   2. **Nudge** (12 s) — one plain question: "sir, sun rahi hoon — boliye?"
 *      Asked at most twice, never during a turn that is still working.
 *   3. **Rest** (25 s) — stop listening entirely and say so, rather than
 *      leaving the mic open forever. The owner can tap to resume, and tapping
 *      is a decision; a spinning mic is not.
 *
 * Every timer is cancelled the moment real speech or a real turn starts, so a
 * slow answer never gets a "sir?" spoken over it.
 *
 * Pure functions + an injectable clock, so the whole ladder is unit-testable
 * without waiting 25 real seconds.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_SILENCE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LEVELS = Object.freeze({
    hmm: 5000,
    nudge: 12000,
    rest: 25000
  });

  const MAX_NUDGES = 2;

  /* Spoken lines. Short on purpose: these interrupt the owner's thinking, so
     they must cost less attention than they return. */
  const LINES = Object.freeze({
    hmm: 'Hmm.',
    nudge: 'Sir, sun rahi hoon — boliye.',
    rest: 'Theek hai, mic band kar rahi hoon. Bolna ho to mic dabaiye.'
  });

  /**
   * What should happen after `silentMs` of no speech.
   *
   * @returns {{action:'wait'|'hmm'|'nudge'|'rest', say:string}}
   *   'wait'  — nothing yet
   *   'hmm'   — say a soft acknowledgement (at most once)
   *   'nudge' — ask plainly (at most MAX_NUDGES times)
   *   'rest'  — close the mic and say so
   */
  function decide({ silentMs = 0, nudges = 0, hmmed = false, busy = false, speaking = false } = {}) {
    // A turn in flight, or Jenni talking, is not silence — never interrupt.
    if (busy || speaking) return { action: 'wait', say: '' };
    if (silentMs >= LEVELS.rest) return { action: 'rest', say: LINES.rest };
    if (silentMs >= LEVELS.nudge) {
      if (nudges >= MAX_NUDGES) return { action: 'rest', say: LINES.rest };
      return { action: 'nudge', say: LINES.nudge };
    }
    if (silentMs >= LEVELS.hmm && !hmmed) return { action: 'hmm', say: LINES.hmm };
    return { action: 'wait', say: '' };
  }

  /**
   * Wake-phrase / short-utterance handling: a microphone hears "hm", "haan",
   * a cough, the TV. Those must count as *speech* (they reset the ladder) but
   * must not be sent to the model as a request.
   *
   * @returns {{meaningful:boolean, resetTimer:boolean}}
   */
  const FILLERS = new Set(['hm', 'hmm', 'hmmm', 'haan', 'han', 'ha', 'ji', 'ji haan', 'hmm hmm', 'ok', 'okay', 'अ', 'हम्म', 'हाँ', 'हां', 'जी', 'ठीक']);

  function classify(text) {
    const norm = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (!norm) return { meaningful: false, resetTimer: false };
    if (FILLERS.has(norm)) return { meaningful: false, resetTimer: true };
    // One syllable is a noise, not instruction ("hm", "ha", "हं"). A real
    // request in Hindi is at least two characters.
    if (norm.length <= 2 && !/[\u0900-\u097f]/.test(norm)) return { meaningful: false, resetTimer: true };
    return { meaningful: true, resetTimer: true };
  }

  /**
   * A timer ladder for a live session. The caller supplies `onEvent` and a
   * `clock`. `start()` arms it, `speech()` resets it, `stop()` disarms it.
   * `tick()` is exposed so tests can advance a fake clock deterministically.
   */
  /* Note `() => Date.now()` and not `Date.now`: capturing the function
     reference freezes the clock at module-load time, which makes the whole
     ladder untestable and would silently misbehave under a fake clock. */
  function createWatcher({ now = () => Date.now(), onEvent = () => {}, levels = LEVELS } = {}) {
    let startedAt = null;
    let lastActivity = 0;
    let nudges = 0;
    let hmmed = false;
    let busy = false;
    let speaking = false;

    const watcher = {
      start() {
        startedAt = now();
        lastActivity = startedAt;
        nudges = 0; hmmed = false;
        return watcher;
      },
      stop() { startedAt = null; return watcher; },
      speech() {
        if (startedAt === null) return watcher;
        lastActivity = now();
        nudges = 0; hmmed = false;
        return watcher;
      },
      /* Her own "hmm" or "sir, boliye?" comes out through the same speaker
         path as a real answer, which would reset the clock and make the ladder
         loop forever (nudge → reset → nudge → …). After speaking a nudge the
         caller restores how long the owner had *actually* been quiet, so the
         next rung happens on schedule. */
      restore(silentMs) {
        if (startedAt === null) return watcher;
        lastActivity = now() - Math.max(0, silentMs);
        return watcher;
      },
      /* `busy`/`speaking` *hold* the ladder, they do not reset it: a turn that
         took 20 seconds should not buy another 25 seconds of patience once it
         ends. Only real speech — or Jenni finishing a sentence — restarts the
         clock, because that is the moment the owner has something to answer. */
      setBusy(v) { busy = Boolean(v); return watcher; },
      setSpeaking(v) { speaking = Boolean(v); if (!speaking) watcher.speech(); return watcher; },
      idleMs() { return startedAt === null ? 0 : Math.max(0, now() - lastActivity); },
      /** Evaluate once. Returns the action taken (so a caller can log it). */
      tick() {
        if (startedAt === null) return 'wait';
        const silentMs = watcher.idleMs();
        const verdict = decide({ silentMs, nudges, hmmed, busy, speaking });
        if (verdict.action === 'hmm') { hmmed = true; onEvent(verdict); }
        else if (verdict.action === 'nudge') { nudges += 1; onEvent(verdict); }
        else if (verdict.action === 'rest') { startedAt = null; onEvent(verdict); }
        return verdict.action;
      },
      state() { return { silentMs: watcher.idleMs(), nudges, hmmed, busy, speaking, armed: startedAt !== null }; }
    };
    return watcher;
  }

  /**
   * Is `heard` just the phone's microphone picking up her own voice?
   * `spoken` is what she said lately: [{ text, endedAt }] (endedAt 0/undefined = still talking).
   * Right after she stops (tail window) any text made only of words she just said is echo.
   * Later, only a long, near-complete copy counts — a short reply that merely shares words
   * with her sentence ("kal ki meeting") is the owner talking.
   */
  const words = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  function isEcho(heard, spoken, now, { tailMs = 2500, windowMs = 9000 } = {}) {
    const h = words(heard);
    if (!h.length) return false;
    for (const s of spoken || []) {
      const age = s.endedAt ? now - s.endedAt : 0;
      if (age > windowMs) continue;
      const pool = new Set(words(s.text));
      const hit = h.filter((w) => pool.has(w)).length / h.length;
      if (age <= tailMs && hit >= 0.85) return true;
      if (h.length >= 6 && hit >= 0.9) return true;
    }
    return false;
  }

  return { decide, classify, createWatcher, isEcho, LINES, LEVELS, MAX_NUDGES, FILLERS };
});
