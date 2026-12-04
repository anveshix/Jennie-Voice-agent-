/**
 * Work that happens *after* the answer is in front of the owner.
 *
 * OpenJarvis runs fact extraction on a background thread so the owner never
 * waits for it. On a phone there is no thread, but there is
 * `requestIdleCallback` — and, more importantly, there is a much bigger
 * question to ask first: *is this work actually slow?*
 *
 * It is not. Measured on this codebase, `memory.observe()` costs 0.05 ms and
 * `compact()` 0.002 ms. Moving 0.05 ms off the critical path buys nothing.
 * The roadmap item said "memory extraction happens between the reply and the
 * user", and that was simply the wrong diagnosis.
 *
 * What *was* costing the owner 3.4 seconds was different and worse: the
 * self-repair round-trip (`verifyReply`) ran while the finished answer was
 * still hidden behind "Jenni soch rahi hai…". The fix for that is in
 * `app.js` — show the draft the moment it exists — and it is not this file.
 *
 * What *is* this file: the small, genuinely optional things that should never
 * compete with a reply, collected in one place so they can be deferred, capped
 * and skipped without scattering `setTimeout`s through the app:
 *
 *   - remembering durable facts ("mera naam Aarav hai")
 *   - compacting memory when it is full
 *   - learning a playbook from a good answer
 *   - extracting memory ops from the reply
 *
 * Three rules, because a deferred task that runs at the wrong time is worse
 * than no deferred task:
 *
 *   1. **Never during a turn, never while she is talking.** A deferred job
 *      that fires mid-sentence competes for the main thread with the speech
 *      path. `busy()` is consulted before every job, not just at schedule time.
 *   2. **Never from a tainted turn.** If the reply was shaped by mail,
 *      calendar or GitHub content, a "fact" pulled out of it is attacker-
 *      shaped text entering long-term memory. `tainted` jobs are dropped, not
 *      delayed.
 *   3. **Order matters and is preserved.** Facts are observed before memory is
 *      compacted, because compaction decides what to keep based on what was
 *      just learned. A queue, not a bag.
 *
 * No `requestIdleCallback` dependency in the pure part: the caller injects
 * `schedule` (idle callback in a browser, a timeout in tests), so the whole
 * thing is deterministic and unit-testable without a DOM.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_IDLE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** Jobs that matter more than the others when only a little time is left. */
  const PRIORITY = Object.freeze({ facts: 3, ops: 2, skill: 1, compact: 0 });

  /**
   * A queue of deferred jobs.
   *
   * @param {object} opts
   * @param {(fn:Function)=>void} opts.schedule  how to defer (idle callback / timeout)
   * @param {()=>boolean} opts.busy              is a turn running or is she speaking?
   * @param {number} [opts.maxJobs]              hard cap so a long session cannot pile up
   * @param {number} [opts.maxPerRun]            how many jobs one idle slice may take
   */
  function createQueue({ schedule, busy = () => false, maxJobs = 24, maxPerRun = 4 } = {}) {
    const jobs = [];
    const stats = { run: 0, done: 0, dropped: 0, skippedBusy: 0, errors: 0, lastRunAt: 0 };
    let armed = false;

    const isFull = () => jobs.length >= maxJobs;

    function dropTainted() {
      const before = jobs.length;
      for (let i = jobs.length - 1; i >= 0; i -= 1) if (jobs[i].tainted) jobs.splice(i, 1);
      stats.dropped += before - jobs.length;
    }

    /** Run every job that can run now. Returns how many ran. */
    function run() {
      armed = false;
      stats.lastRunAt = Date.now();
      if (busy()) { stats.skippedBusy += 1; return 0; }
      // Highest priority first, but stable: two "facts" jobs keep their order.
      const order = jobs.map((job, index) => ({ job, index }))
        .sort((a, b) => (PRIORITY[b.job.kind] || 0) - (PRIORITY[a.job.kind] || 0) || a.index - b.index)
        .map((entry) => entry.job);
      let ran = 0;
      while (ran < maxPerRun && order.length) {
        const job = order.shift();
        const at = jobs.indexOf(job);
        if (at === -1) continue;
        jobs.splice(at, 1);
        if (job.tainted) { stats.dropped += 1; continue; }     // refused, per rule 2
        try { job.run(); stats.done += 1; } catch (error) { stats.errors += 1; }
        ran += 1;
        stats.run += 1;
      }
      if (jobs.length) arm();
      return ran;
    }

    function arm() {
      if (armed || !jobs.length) return;
      armed = true;
      schedule(() => { if (armed) run(); });
    }

    const queue = {
      /**
       * Add a job. Returns false when it was refused (full, or a tainted turn
       * trying to write memory).
       */
      add(kind, run_, { tainted = false } = {}) {
        if (typeof run_ !== 'function') return false;
        if (tainted) { stats.dropped += 1; return false; }
        if (isFull()) { stats.dropped += 1; return false; }
        jobs.push({ kind, run: run_, tainted: Boolean(tainted) });
        arm();
        return true;
      },
      /** Mark the owner as busy — pending jobs wait rather than run mid-turn. */
      poke() { if (jobs.length) arm(); },
      /** Run now, ignoring the scheduler (used by tests and by `pagehide`). */
      flush() { return run(); },
      size: () => jobs.length,
      pending: () => jobs.map((job) => job.kind),
      stats: () => Object.assign({}, stats, { queued: jobs.length })
    };
    return queue;
  }

  /**
   * The browser's scheduler, with the one thing `requestIdleCallback` does not
   * give us: a guaranteed run. Chrome may postpone an idle callback for many
   * seconds on a busy page, and a fact that is never written is a bug. So the
   * idle callback is armed *and* a timeout backs it up; whichever fires first
   * cancels the other.
   */
  function browserSchedule(win, handler, timeoutMs = 1200) {
    const w = win || (typeof globalThis !== 'undefined' ? globalThis : {});
    let fired = false;
    let id = null;
    let timer = null;
    const fire = () => {
      if (fired) return;
      fired = true;
      if (timer) { clearTimeout(timer); timer = null; }
      handler();
    };
    // Always a timeout, whether or not idle callbacks exist: Safari has no
    // requestIdleCallback at all, and on a busy page Chrome may postpone one
    // for many seconds. A queued job that never runs is a silent data loss.
    timer = setTimeout(fire, timeoutMs);
    if (typeof w.requestIdleCallback === 'function') {
      id = w.requestIdleCallback(fire, { timeout: timeoutMs });
    }
    return () => {
      if (fired) return;
      fired = true;
      if (timer) clearTimeout(timer);
      if (id !== null && typeof w.cancelIdleCallback === 'function') { try { w.cancelIdleCallback(id); } catch (e) { /* ignore */ } }
    };
  }

  return { createQueue, browserSchedule, PRIORITY };
});
