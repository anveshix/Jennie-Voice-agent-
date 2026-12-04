/**
 * The bottom bar, in one place.
 *
 * There were seven tabs — Chat · Voice · Office · Intezaar · Drafts · Drive ·
 * Setup — on a phone that fits about five. Seven equally-weighted destinations
 * is not navigation, it is a filing cabinet: the thing you actually do all day
 * (talk to Jenni) got the same weight as a settings page, and "Office" (a
 * template picker) took a permanent slot away from "Intezaar" (something
 * waiting for your decision).
 *
 * Five is the number that fits a thumb without shrinking the labels.
 *
 * What moved, and why *that*:
 *
 *   - **Office → inside Chat.** Making a notice is not a place you go, it is a
 *     thing you ask for ("notice banao"). The sheet still exists and still
 *     works exactly the same; it is opened from the composer's new "＋" instead
 *     of from a tab. Nothing was deleted.
 *   - **Setup → the gear in the app bar**, which already opened it. A tab and a
 *     gear that do the same thing is two doors to one room.
 *
 * Everything here is data, so the bar, the hash router and the tests cannot
 * disagree about what a tab is.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_NAV = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * The bar, in order. `sheet` is the panel a tab opens (null = the chat
   * itself). `badge` names the counter that hides itself at zero.
   */
  const TABS = Object.freeze([
    { id: 'chat', label: 'Chat', sheet: null },
    { id: 'voice', label: 'Voice', sheet: null },
    { id: 'waiting', label: 'Intezaar', sheet: 'waiting', badge: 'waitCount' },
    { id: 'drafts', label: 'Drafts', sheet: 'drafts', badge: 'draftCount' },
    { id: 'drive', label: 'Drive', sheet: 'drive' }
  ]);

  /**
   * Panels that are still routable (a link, the back button, `#office`) but are
   * not tabs. Keeping them here is what stops "we removed the tab" from
   * silently breaking every old link someone bookmarked.
   */
  const OFF_TABS = Object.freeze([
    { id: 'office', sheet: 'office', openedBy: 'composer-plus' },
    { id: 'setup', sheet: 'setup', openedBy: 'appbar-gear' }
  ]);

  const ALIASES = Object.freeze({ home: 'chat', settings: 'setup', queue: 'waiting' });

  const ids = () => TABS.map((t) => t.id);

  /** Every route the hash parser will accept, tabs first. */
  const routes = () => ids().concat(OFF_TABS.map((t) => t.id));

  /** "settings" → "setup", and anything unknown → ''. */
  function route(raw) {
    const name = String(raw || '').replace(/^#/, '').trim().toLowerCase();
    const resolved = ALIASES[name] || name;
    return routes().includes(resolved) ? resolved : '';
  }

  /** Which tab should look active while `sheetName` is open. */
  function activeTab(sheetName) {
    if (!sheetName || sheetName === 'chat' || sheetName === 'voice') return 'chat';
    const tab = TABS.find((t) => t.sheet === sheetName);
    // An off-tab sheet keeps Chat lit: it was opened *from* the conversation.
    return tab ? tab.id : 'chat';
  }

  /** Is this sheet reachable from the bar at all? */
  const isTab = (sheetName) => TABS.some((t) => t.sheet === sheetName);

  /**
   * Screens worth resuming on the next launch.
   *
   * Only the bar. "Where was I?" has a meaning for a place you *went* (Drafts,
   * Intezaar, Drive) and none for a tool you opened from the conversation:
   * leaving Office open, switching tabs and coming back an hour later used to
   * land straight on the Office sheet, as if the app had forgotten it was a
   * chat. Chat itself is the default, so it is not "remembered" either.
   */
  const RESUMABLE = Object.freeze(['waiting', 'drafts', 'drive']);
  const resumable = (screen) => RESUMABLE.includes(String(screen || ''));

  return { TABS, OFF_TABS, ALIASES, RESUMABLE, ids, routes, route, activeTab, isTab, resumable };
});
