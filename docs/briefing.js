/**
 * Spoken briefing — the owner's day, written to be *heard* rather than read.
 *
 * The idea (and one line of the craft) comes from OpenJarvis's
 * `configs/openjarvis/prompts/personas/jarvis.md`: an honorific used two or
 * three times per briefing — greeting, middle, close — and never every sentence,
 * "that would be a parody, not Jarvis". Also: no markdown, no emoji, no bullets,
 * because the output goes through a speaker; and skip what is unavailable
 * silently instead of narrating failures.
 *
 * Everything here is computed locally from tasks and calendar events. No model
 * call, no network — so it works offline, costs nothing, and can be spoken the
 * moment the app opens.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_BRIEFING = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ITEMS = 3;
  const MAX_CHARS = 320;          // ~20 seconds of speech: a briefing, not a lecture
  const DAY = 86400000;

  const istParts = (ms) => {
    const f = (o) => new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: 'Asia/Kolkata' }, o)).format(new Date(ms));
    return {
      hour: Number(f({ hour: 'numeric', hour12: false })) % 24,
      hhmm: f({ hour: '2-digit', minute: '2-digit', hour12: false })
    };
  };

  const greetingFor = (hour) => (hour < 5 ? 'Namaste sir, abhi raat hai'
    : hour < 12 ? 'Good morning sir'
      : hour < 17 ? 'Good afternoon sir'
        : hour < 21 ? 'Good evening sir'
          : 'Namaste sir');

  const short = (text, max = 70) => {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s.replace(/[.;,]+$/, '');
    const cut = s.slice(0, max);
    const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf(','), cut.lastIndexOf(';'));
    return (at > 30 ? cut.slice(0, at) : cut).replace(/[.;,]+$/, '') + '…';
  };

  const clock = (iso) => {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const { hhmm } = istParts(t);
    const [h, m] = hhmm.split(':').map(Number);
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' am' : ' pm');
  };

  /**
   * @param {{tasks?: Array, events?: Array, now?: number, name?: string, calendarDown?: boolean}} input
   *   tasks:  { text, due, cat, repeat }   (due may be a date string or words)
   *   events: { title, start }             today's calendar, already fetched
   * @returns {{text: string, speech: string, items: Array, empty: boolean}}
   */
  function compose(input = {}) {
    const now = input.now || Date.now();
    const { hour } = istParts(now);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(now));
    const tasks = (input.tasks || []).filter((t) => t && t.cat === 'task' && t.text);
    const events = Array.isArray(input.events) ? input.events.filter((e) => e && e.title) : [];

    const dueDate = (t) => {
      const d = String(t.due || '').trim();
      if (!d) return '';
      const ms = Date.parse(d);
      if (Number.isFinite(ms)) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
      return '';
    };

    const items = [];
    tasks.forEach((t) => {
      const d = dueDate(t);
      const state = !d ? 'open'
        : d < today ? 'overdue'
          : d === today ? 'today'
            : Date.parse(d) - Date.parse(today) <= 2 * DAY ? 'soon' : 'later';
      if (state === 'later') return;
      items.push({ kind: 'task', state, text: t.text, when: d && d !== today ? d : '' });
    });
    // Today's calendar first: a 9 am meeting beats a task with no date.
    events.forEach((e) => {
      const at = Date.parse(e.start || '');
      if (!Number.isFinite(at) || at < now - 30 * 60000) return;       // already over
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(at));
      if (day !== today) return;
      items.push({ kind: 'event', state: 'timed', text: e.title, when: clock(e.start), at });
    });

    const rank = { timed: 0, overdue: 1, today: 2, soon: 3, open: 4 };
    items.sort((a, b) => {
      const r = (rank[a.state] ?? 9) - (rank[b.state] ?? 9);
      if (r) return r;
      return (a.at || 0) - (b.at || 0);
    });
    const top = items.slice(0, MAX_ITEMS);

    const say = (it) => {
      if (it.kind === 'event') return short(it.text) + (it.when ? ' ' + it.when : '');
      if (it.state === 'overdue') return short(it.text) + ', jo pending hai';
      if (it.state === 'today') return short(it.text) + ', aaj';
      if (it.state === 'soon') return short(it.text) + ', agle do din me';
      return short(it.text);
    };

    const parts = [];
    let speech;
    if (!top.length) {
      speech = greetingFor(hour) + '. Aaj koi zaroori kaam pending nahi hai. Aaram se shuru karein — bataiye kya karna hai?';
      parts.push(speech);
    } else {
      const head = greetingFor(hour) + '.';
      const body = 'Aaj ' + top.map(say).join('; ') + '.';
      const rest = items.length - top.length;
      const tail = rest === 1 ? ' Aur ek chhota kaam hai.'
        : rest > 1 ? ` Aur ${rest} chhote kaam hain.`
          : '';
      speech = `${head} ${body}${tail} Sir, kahan se shuru karein?`;
      parts.push(head, body + tail, 'Sir, kahan se shuru karein?');
    }

    // Calendar unavailable: say nothing about it (OpenJarvis's rule) — but do not
    // claim the day is empty when we simply could not look.
    let text = speech;
    if (input.calendarDown && !top.length) {
      text = greetingFor(hour) + '. Calendar abhi nahi khula, lekin aaj koi task pending nahi hai. Bataiye kya karna hai?';
    }
    if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS - 1).replace(/[ ,;]+$/, '') + '…';

    return { text, speech: text, items: top, empty: !top.length };
  }

  /** "briefing sunao" / "aaj ka plan" — the phrases that ask for this on purpose. */
  const WANT_RE = /\b(briefing|brief|aaj ka plan|aaj kya hai|din bhar|sunao.*plan|plan sunao|what'?s today|my day)\b/i;
  const wants = (text) => WANT_RE.test(String(text || ''));

  /** True when the briefing should be read aloud automatically (once a day, voice on). */
  function shouldSpeak({ now = Date.now(), lastSpoken = 0, voiceOn = true, enabled = true } = {}) {
    if (!enabled || !voiceOn) return false;
    const { hour } = istParts(now);
    if (hour < 5 || hour >= 22) return false;        // never at 2 am
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(now));
    const lastDay = lastSpoken ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(lastSpoken)) : '';
    return day !== lastDay;
  }

  return { compose, wants, shouldSpeak, greetingFor, clock, MAX_ITEMS, MAX_CHARS };
});
