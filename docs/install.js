/**
 * Installing Jenni as a real app.
 *
 * The manifest and the service worker were already here, but nothing ever
 * asked the browser to install — so on Android the app lived in a tab forever,
 * and on iOS it was unknown that it *can* be installed at all. This module is
 * the entire install story in one place:
 *
 *   - capture `beforeinstallprompt` (it fires once, early, and is gone if you
 *     let it pass) and keep the event until the owner is ready
 *   - report where we are: installable / installed / iOS-only / already an app
 *   - give the right words for each platform, because "install" is a button on
 *     Android and a Share-sheet chore on iOS, and pretending otherwise makes
 *     the app look broken
 *
 * Deliberately no nagging: the banner is shown once, remembered when
 * dismissed, and never shown again inside a standalone window (where installing
 * is already done and a banner would be nonsense).
 *
 * Pure state machine; the caller owns the DOM.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_INSTALL = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DISMISS_KEY = 'jenni_install_dismissed_v1';

  /** Is this page already running as an installed app? */
  function isStandalone(win) {
    const w = win || {};
    try {
      if (w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) return true;
      if (w.matchMedia && w.matchMedia('(display-mode: fullscreen)').matches) return true;
    } catch (e) { /* ignore */ }
    // iOS predates display-mode and still reports navigator.standalone.
    return Boolean(w.navigator && (w.navigator.standalone === true));
  }

  /** iOS/iPadOS cannot be installed by us: only Safari's Share sheet can. */
  function isIos(win) {
    const nav = (win && win.navigator) || {};
    const ua = String(nav.userAgent || '');
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    // iPadOS 13+ pretends to be a Mac; the touch count gives it away.
    return /Macintosh/.test(ua) && Number(nav.maxTouchPoints) > 1;
  }

  /**
   * Decide what the app should say right now.
   *
   * @param {object} s
   * @param {object} s.prompt     the captured beforeinstallprompt event, if any
   * @param {boolean} s.standalone running as an installed app?
   * @param {boolean} s.ios
   * @param {boolean} s.dismissed  the owner already said "not now"
   * @returns {{state:'installed'|'ready'|'ios'|'unavailable'|'dismissed', canAsk:boolean, title:string, body:string, action:string}}
   */
  function status({ prompt = null, standalone = false, ios = false, dismissed = false } = {}) {
    if (standalone) {
      return {
        state: 'installed', canAsk: false,
        title: 'App ki tarah chal rahi hai',
        body: 'Home screen se khulti hai, apni window me — browser tab nahi.',
        action: ''
      };
    }
    if (prompt) {
      return {
        state: 'ready', canAsk: true,
        title: 'Phone par app jaisi laga lo',
        body: 'Home screen par icon, alag window, aur offline shell — ek tap me.',
        action: 'Install karo'
      };
    }
    if (ios) {
      // No programmatic install on iOS. Say exactly where the button is.
      return {
        state: 'ios', canAsk: false,
        title: 'iPhone par home screen par jodo',
        body: 'Safari ke Share button (□↑) se "Add to Home Screen" chuno.',
        action: ''
      };
    }
    return {
      state: 'unavailable', canAsk: false,
      title: 'Is browser me install nahi ho sakta',
      body: 'Chrome (Android) ya Edge par kholo, phir menu se "Install app" chuno.',
      action: ''
    };
  }

  /** The one place that decides whether a banner is welcome at all. */
  function shouldOffer(info, { dismissed = false, standalone = false } = {}) {
    if (!info || !info.canAsk) return false;
    if (standalone || info.state === 'installed') return false;
    return !dismissed;
  }

  const rememberDismissed = (win) => {
    try { (win || globalThis).localStorage.setItem(DISMISS_KEY, '1'); } catch (e) { /* private mode */ }
  };
  const wasDismissed = (win) => {
    try { return (win || globalThis).localStorage.getItem(DISMISS_KEY) === '1'; } catch (e) { return false; }
  };

  /**
   * Owns the captured event. `capture()` must be wired to the window's
   * `beforeinstallprompt` as early as possible — the event is fire-once.
   */
  function createController(win, onChange = () => {}) {
    const w = win || {};
    let prompt = null;
    let settled = false;

    /* `dismissed` is answered by the controller, not by `status()`: the *facts*
       about a device do not change when the owner says "not now" — only our
       willingness to ask does. Folding the two together is how apps end up
       offering an install they cannot perform. */
    const snapshot = () => {
      const info = status({ prompt, standalone: isStandalone(w), ios: isIos(w) });
      return Object.assign({}, info, { dismissed: wasDismissed(w), canAsk: info.canAsk && !wasDismissed(w) });
    };

    return {
      capture(event) {
        if (!event) return;
        // Stopping the default keeps Chrome from showing its own mini-infobar
        // on top of ours; we still call prompt() when the owner taps.
        if (typeof event.preventDefault === 'function') event.preventDefault();
        prompt = event;
        settled = false;
        onChange(snapshot());
      },
      install() {
        if (!prompt || settled) return Promise.resolve({ outcome: 'unavailable' });
        settled = true;
        const ev = prompt;
        prompt = null;                       // a prompt event can only be used once
        // A few embedded WebViews fire this event without a working prompt().
        // Trusting it throws *inside a click handler*, which on a phone looks
        // like the button is dead rather than like a bug — so check, and fall
        // back to the "here is how" path instead of throwing.
        if (typeof ev.prompt !== 'function') {
          onChange(snapshot());
          return Promise.resolve({ outcome: 'unavailable' });
        }
        return Promise.resolve(ev.prompt())
          .then(() => { const choice = ev.userChoice ? ev.userChoice : null; return choice; })
          .then((choice) => {
            const outcome = (choice && choice.outcome) || 'dismissed';
            if (outcome === 'dismissed') rememberDismissed(w);
            onChange(snapshot());
            return { outcome };
          })
          .catch(() => { onChange(snapshot()); return { outcome: 'unavailable' }; });
      },
      /** The owner tapped "not now": remember it and stop asking. */
      dismiss() { rememberDismissed(w); onChange(snapshot()); },
      status: snapshot,
      markInstalled() {
        prompt = null;
        onChange(snapshot());
      }
    };
  }

  return { status, shouldOffer, createController, isStandalone, isIos, wasDismissed, rememberDismissed, DISMISS_KEY };
});
