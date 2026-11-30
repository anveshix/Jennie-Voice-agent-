/**
 * Permission memory — ask once, remember the answer, and make it revocable.
 *
 * Borrowed from OpenJarvis's `tools/approval_store.py`: an approval keyed by
 * "{action}:{fingerprint}" with a tier that decides whether a decision may be
 * remembered at all. The central idea is that safety and friction are not the
 * same axis — asking the identical question every morning does not make the
 * owner safer, it trains them to click "Allow" without reading.
 *
 * Two rules keep that idea honest for a school principal:
 *
 *   1. Scope by the *arguments*, not just the tool. "Always allow Gmail drafts"
 *      is never enough — a rule for drafts to `@cbse.gov.in` must not silently
 *      cover a draft to a parent's address.
 *   2. External and destructive actions are never remembered automatically.
 *      Only an explicit "always allow for this" creates a rule, and a tainted
 *      turn (content that came from mail/web/GitHub) ignores rules entirely.
 *
 * Pure functions; the caller persists the rule list.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_APPROVALS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_RULES = 40;
  const MAX_RULE_AGE = 120 * 86400000;   // a remembered decision expires after ~4 months
  const MAX_USES = 200;                  // and so does one used to death

  /* Which scope a tool's arguments describe. Order matters: first non-empty wins. */
  const SCOPES = {
    gmail_draft: (a) => {
      const domain = String((a && a.to) || '').split('@')[1] || '';
      return domain ? 'domain:' + domain.toLowerCase().replace(/^www\./, '') : '';
    },
    calendar_create_event: (a) => {
      const words = String((a && a.title) || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
      // the first meaningful word is enough to separate "staff meeting" from "PTM"
      const stop = new Set(['the', 'and', 'for', 'with', 'ka', 'ki', 'ke', 'me', 'mein']);
      const hit = words.find((w) => !stop.has(w));
      return hit ? 'title:' + hit : '';
    },
    delegate_nevermind: (a) => {
      const m = String((a && a.request) || '').toLowerCase().match(/\b(question paper|worksheet|quiz|lesson plan|paper|notes)\b/);
      return m ? 'kind:' + m[1] : '';
    },
    forget: () => 'all',
    correct_memory: () => 'all'
  };

  /** Tools whose "always" choice is allowed at all. Read tools never ask. */
  const REMEMBERABLE = new Set(['gmail_draft', 'calendar_create_event', 'delegate_nevermind', 'forget', 'correct_memory', 'add_task', 'complete_task', 'remember', 'make_document']);

  function scopeOf(name, args) {
    const fn = SCOPES[name];
    if (!fn) return '';
    try { return String(fn(args || {}) || '').slice(0, 80); } catch (e) { return ''; }
  }

  const keyOf = (name, args) => {
    const scope = scopeOf(name, args);
    return scope ? name + ':' + scope : '';
  };

  /** Can a decision for this call be remembered? (never for tainted turns) */
  function rememberable(name, turn) {
    return REMEMBERABLE.has(name) && !(turn && turn.tainted);
  }

  function usable(rule, now) {
    if (!rule || !rule.key) return false;
    if (rule.expires && rule.expires < (now || Date.now())) return false;
    if ((rule.uses || 0) >= MAX_USES) return false;
    return true;
  }

  /**
   * Look up a remembered "always allow" for this exact call.
   * @returns {rule|null}
   */
  function find(rules, name, args, { turn, now } = {}) {
    if (!rememberable(name, turn)) return null;
    const key = keyOf(name, args);
    if (!key) return null;
    const t = now || Date.now();
    return (rules || []).find((r) => r && r.key === key && r.decision === 'always' && usable(r, t)) || null;
  }

  /**
   * Record a decision. Returns a new rule list (never mutates the input).
   * Only 'always' is stored — a one-off "allow" must not quietly become policy.
   */
  function remember(rules, name, args, { turn, now } = {}) {
    if (!rememberable(name, turn)) return (rules || []).slice();
    const key = keyOf(name, args);
    if (!key) return (rules || []).slice();
    const t = now || Date.now();
    const next = (rules || []).filter((r) => r && r.key !== key);
    next.push({ key, action: name, scope: scopeOf(name, args), decision: 'always', uses: 0, made: t, last: t, expires: t + MAX_RULE_AGE });
    return next.sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, MAX_RULES);
  }

  /** Count a use so MAX_USES eventually forces a fresh question. */
  function consumed(rules, key, now) {
    const t = now || Date.now();
    return (rules || []).map((r) => (r && r.key === key ? Object.assign({}, r, { uses: (r.uses || 0) + 1, last: t }) : r));
  }

  function forget(rules, key) {
    return (rules || []).filter((r) => !r || r.key !== key);
  }

  /** Drop expired rules; called at boot so storage does not grow forever. */
  function prune(rules, now) {
    const t = now || Date.now();
    return (rules || []).filter((r) => r && usable(r, t) && r.decision === 'always').slice(0, MAX_RULES);
  }

  /** One line the owner can read without knowing what a "key" is. */
  function label(rule) {
    if (!rule) return '';
    const scope = String(rule.scope || '');
    const what = {
      gmail_draft: 'Gmail draft bhejna',
      calendar_create_event: 'Calendar event banana',
      delegate_nevermind: 'NeverMind ko kaam dena',
      forget: 'Memory se hataana',
      correct_memory: 'Memory sudhaarna',
      add_task: 'Task add karna',
      complete_task: 'Task pura mark karna',
      remember: 'Baat yaad rakhna',
      make_document: 'Document banana'
    }[rule.action] || rule.action;
    const detail = scope.startsWith('domain:') ? ' → ' + scope.slice(7)
      : scope.startsWith('title:') ? ' — "' + scope.slice(6) + '"'
        : scope.startsWith('kind:') ? ' (' + scope.slice(5) + ')'
          : '';
    return what + detail;
  }

  return { scopeOf, keyOf, rememberable, find, remember, consumed, forget, prune, label, usable, MAX_RULES, MAX_USES, MAX_RULE_AGE };
});
