/**
 * Native bridge — the Android app's floating bubble, widgets and quick tile.
 *
 * In the APK, Jenni's brain still lives in this web app (the key stays in the
 * PIN vault here). The native side only *hands work over*: the bubble hears a
 * sentence over any app, the widget's mic button is pressed, the quick tile is
 * tapped. Each of those opens Jenni with a small "handoff" — voice, text,
 * edit, type, bubble or home — and this file decides what the page does with
 * it.
 *
 * Rules that keep this safe and predictable:
 *   • the native side only delivers handoffs that carry this install's secret
 *     token, so another app cannot make Jenni send text;
 *   • a handoff waits while Jenni is locked and runs right after unlock;
 *   • text is trimmed and capped, kinds are a closed list;
 *   • in a normal browser `available` is false and nothing here does anything.
 *
 * Pure planning (normalize / plan) is separate from the Capacitor calls so it
 * can be tested without a phone.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_NATIVE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KINDS = ['voice', 'text', 'edit', 'type', 'bubble', 'home'];
  const MAX_TEXT = 4000;

  /** One handoff from the native side, cleaned. Unknown kinds are dropped. */
  function normalize(item) {
    if (!item || typeof item !== 'object') return null;
    const kind = String(item.kind || '').toLowerCase();
    if (!KINDS.includes(kind)) return null;
    const text = String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    if ((kind === 'text') && !text) return null;     // nothing to send
    return { kind, text };
  }

  /**
   * What the page should do with a handoff right now.
   *   ctx.locked  — PIN screen is showing (or the app is not on screen yet)
   *   ctx.hasKey  — an API key (or Live key) is configured
   * Returns { do: 'wait' | 'voice' | 'send' | 'edit' | 'type' | 'bubble' | 'home' | 'setup', text }
   */
  function plan(item, ctx) {
    const h = normalize(item);
    if (!h) return { do: 'none', text: '' };
    const c = ctx || {};
    if (c.locked) return { do: 'wait', text: h.text, kind: h.kind };
    if (h.kind === 'home') return { do: 'home', text: '' };
    if (h.kind === 'bubble') return { do: 'bubble', text: '' };
    if (h.kind === 'type') return { do: 'type', text: '' };
    if (h.kind === 'edit') return { do: 'edit', text: h.text };
    // voice and text both need a model; without a key, land on Setup but keep
    // the sentence in the box so nothing they said is lost
    if (!c.hasKey) return { do: 'setup', text: h.text };
    if (h.kind === 'voice') return { do: 'voice', text: '' };
    return { do: 'send', text: h.text };
  }

  /** The Capacitor plugin, or null outside the APK (or in an old APK). */
  function plugin(win) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    const cap = w && w.Capacitor;
    if (!cap || !cap.Plugins) return null;
    const p = cap.Plugins.JenniNative;
    return p && typeof p.status === 'function' ? p : null;
  }

  /** A thin promise-safe wrapper: every call resolves, never throws. */
  function createBridge(win) {
    const p = plugin(win);
    const safe = (name, args, fallback) => {
      if (!p || typeof p[name] !== 'function') return Promise.resolve(fallback);
      try {
        return Promise.resolve(p[name](args || {})).catch(() => fallback);
      } catch (error) {
        return Promise.resolve(fallback);
      }
    };
    const OFF = { available: false, overlay: false, running: false, mic: false, widgets: false };
    return {
      available: Boolean(p),
      status: () => safe('status', null, OFF).then((s) => Object.assign({}, OFF, s || {}, { available: Boolean(p) })),
      startBubble: () => safe('startBubble', null, { started: false }),
      stopBubble: () => safe('stopBubble', null, { stopped: false }),
      openOverlaySettings: () => safe('openOverlaySettings', null, {}),
      setVoiceLang: (lang) => safe('setVoiceLang', { lang: String(lang || 'hi-IN') }, {}),
      pinWidget: (which) => safe('pinWidget', { which: which === 'mic' ? 'mic' : 'main' }, { asked: false }),
      consume: () => safe('consume', null, { items: [] }).then((r) => ((r && Array.isArray(r.items)) ? r.items : [])),
      onHandoff(fn) {
        if (!p || typeof p.addListener !== 'function') return;
        try { Promise.resolve(p.addListener('handoff', () => fn())).catch(() => {}); } catch (error) { /* ignore */ }
      }
    };
  }

  return { KINDS, MAX_TEXT, normalize, plan, plugin, createBridge };
});
