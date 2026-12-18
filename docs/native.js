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
 *   • a request older than 10 minutes is never sent by itself — its words
 *     wait in the message box for a look first;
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
  // A request that waited longer than this (phone locked, Jenni never opened)
  // is not acted on by itself: old words land in the box to check, and an old
  // "listen" does not suddenly open the mic.
  const STALE_MS = 10 * 60 * 1000;

  /** One handoff from the native side, cleaned. Unknown kinds are dropped. */
  function normalize(item) {
    if (!item || typeof item !== 'object') return null;
    const kind = String(item.kind || '').toLowerCase();
    if (!KINDS.includes(kind)) return null;
    const text = String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    if ((kind === 'text') && !text) return null;     // nothing to send
    const at = Number(item.at);
    return { kind, text, at: Number.isFinite(at) && at > 0 ? at : 0 };
  }

  /** True when a handoff waited too long to run without a fresh look. */
  function isStale(h, now) {
    if (!h || !h.at || !Number.isFinite(Number(now))) return false;
    return Number(now) - h.at > STALE_MS;
  }

  /**
   * What the page should do with a handoff right now.
   *   ctx.locked  — PIN screen is showing (or the app is not on screen yet)
   *   ctx.hasKey  — an API key (or Live key) is configured
   *   ctx.now     — current time in ms (optional; enables the stale check)
   * Returns { do: 'wait' | 'voice' | 'send' | 'edit' | 'type' | 'bubble' | 'home' | 'setup', text, stale? }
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
    if (isStale(h, c.now)) {
      if (h.kind === 'text') return { do: 'edit', text: h.text, stale: true };
      if (h.kind === 'voice') return { do: 'home', text: '', stale: true };
    }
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

  const PHONE_OFF = {
    supported: false, consented: false, enrolled: false, secure: false,
    service: false, connected: false, ownMic: false, ready: false
  };

  /**
   * Where phone control stands, as one step for the Home card.
   *   'unsupported' — Android older than 13 (voice lock cannot be guaranteed)
   *   'ownMic'      — this phone's speech service insists on its own mic, so
   *                   the words cannot be tied to the checked voice; stays off
   *   'setup'       — agree, screen lock, record 5 sentences
   *   'lock'        — a screen lock is needed (it was removed after setup)
   *   'service'     — switch on "Jenni हाथ" in Accessibility settings
   *   'starting'    — switched on, the service is still connecting
   *   'ready'       — the bubble's ✋ works
   */
  function phoneStep(s) {
    const x = Object.assign({}, PHONE_OFF, s || {});
    if (!x.supported) return 'unsupported';
    if (x.ownMic) return 'ownMic';
    if (!x.consented || !x.enrolled) return 'setup';
    if (!x.secure) return 'lock';
    if (!x.service) return 'service';
    if (!x.connected) return 'starting';
    return x.ready ? 'ready' : 'starting';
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
      // Phone control (हाथ): status and setup only. There is deliberately no
      // call here that taps, types or opens apps — the page and its AI model
      // can never drive the phone. Commands come only from the bubble's ✋.
      // null = this APK has no phone control at all (an older build)
      phoneStatus: () => ((p && typeof p.phoneStatus === 'function')
        ? safe('phoneStatus', null, PHONE_OFF).then((s) => Object.assign({}, PHONE_OFF, s || {}))
        : Promise.resolve(null)),
      phoneSetup: () => safe('phoneSetup', null, { opened: false }),
      phoneOff: () => safe('phoneOff', null, { off: false }),
      openAccessibilitySettings: () => safe('openAccessibilitySettings', null, {}),
      openAppInfo: () => safe('openAppInfo', null, {}),
      phoneLog: () => safe('phoneLog', null, { items: [] }).then((r) => ((r && Array.isArray(r.items)) ? r.items : [])),
      phoneClearLog: () => safe('phoneClearLog', null, {}),
      consume: () => safe('consume', null, { items: [] }).then((r) => ((r && Array.isArray(r.items)) ? r.items : [])),
      onHandoff(fn) {
        if (!p || typeof p.addListener !== 'function') return;
        try { Promise.resolve(p.addListener('handoff', () => fn())).catch(() => {}); } catch (error) { /* ignore */ }
      }
    };
  }

  return { KINDS, MAX_TEXT, STALE_MS, PHONE_OFF, normalize, isStale, plan, phoneStep, plugin, createBridge };
});
