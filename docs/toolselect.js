/**
 * Tool selection — send a model only the tools this turn could plausibly need.
 *
 * Borrowed from OpenJarvis, which carries 40+ tools but never pays for all of
 * them at once: tools are registered lazily and each model gets its own trimmed
 * descriptions (`tools/description_loader.py`, `core/registry.py`). Jenni sends
 * all 15 schemas on every tool-capable turn — 5.6 KB, roughly 1,400 tokens of
 * free-tier budget spent before the owner has said anything.
 *
 * The policy here is deliberately timid, because a missing tool is far worse
 * than a wasted token:
 *
 *   - CORE always travels (tasks, memory, today). They are cheap, they are what
 *     "what's pending?" turns need, and the model uses them unprompted.
 *   - An optional tool joins when a keyword says it might matter.
 *   - If nothing matches, or the message is long/enumerative ("draft a mail,
 *     check my calendar and also look at this repo"), the whole set is sent.
 *
 * Pure functions; no DOM, no clock.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_TOOLSELECT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CORE = ['today_overview', 'list_tasks', 'add_task', 'complete_task', 'remember', 'search_memory'];

  /** Words that mean "about my own list", with no outside service implied. */
  const TASK_RE = /\b(tasks?|kaam|pending|overdue|deadline|due|todo|to-do|remind\w*|yaad dila\w*|aaj|kal|parso|adiyat|schedule|plan)\b|काम|कार्य|कार्यसूची|आज|कल|परसों|याद\s?दिला|सूची|पेंडिंग/i;

  /** Optional tool → the words that justify it. */
  const OPTIONAL = {
    make_document: /\b(notices?|circulars?|letters?|applications?|notesheets?|note ?sheets?|rosters?|routines?|time ?tables?|drafts?|documents?|paripatra|suchna|patra|aavedan|likh|bana)\w*|परिपत्र|सूचना|पत्र|आवेदन|नोटशीट|रोस्टर|समय\s?सारणी|ड्राफ्ट|दस्तावेज़|लिख|बना/i,
    calendar_events: /\b(calendar|schedules?|meetings?|events?|aaj kya hai|din ka plan|appointments?|programmes?|programs?)\b|कैलेंडर|बैठक|कार्यक्रम|मीटिंग|दिन\s?का\s?कार्यक्रम/i,
    review_document: /\b(draft|letter|document|doc|circular|notice|application|patra|order)\b.*\b(check|verify|review|jaanch\w*|jaach\w*|cross.?check|proof\w*)|\b(check|verify|review|jaanch\w*|cross.?check|proof\w*)\b.*\b(draft|letter|document|doc|circular|notice|application|patra|order)\b|(पत्र|ड्राफ्ट|दस्तावेज|परिपत्र|सूचना).*(जाँच|जांच|सत्यापन|चेक)|(जाँच|जांच|सत्यापन|चेक).*(पत्र|ड्राफ्ट|दस्तावेज|परिपत्र|सूचना)/i,
    save_to_drive: /\b(drive|google doc)\b|ड्राइव/i,
    drive_search: /\b(drive|folders?|files?|lesson ?plans?|ncert|circulars?|sa1|marksheets?|pdf|docx?)\b|ड्राइव|फ़ाइल|फाइल|फोल्डर|पाठ\s?योजना|नोट्स|परिपत्र|रिज़ल्ट|परिणाम|ढूँढ|ढूंढ|निकाल/i,
    drive_read: /\b(drive|folders?|files?|lesson ?plans?|ncert|circulars?|sa1|marksheets?|pdf|docx?)\b|ड्राइव|फ़ाइल|फाइल|फोल्डर|पाठ\s?योजना|नोट्स|परिपत्र|रिज़ल्ट|परिणाम|ढूँढ|ढूंढ|निकाल/i,
    gmail_search: /\b(mails?|emails?|gmail|inbox|unread|messages?)\b|मेल|ईमेल|इनबॉक्स|संदेश|पत्र\s?देख/i,
    gmail_draft: /\b(mails?|emails?|gmail|repl(y|ies)|forwards?|bhej\w*|drafts?)\b|मेल|ईमेल|जवाब\s?भेज|भेज/i,
    calendar_create_event: /\b(events?|meetings?|schedules?|calendar me|appointments?|programs?)\b|बैठक|कार्यक्रम|मीटिंग|कैलेंडर\s?में/i,
    delegate_nevermind: /\bnevermind\b|\bagents?\b|\b(make|banao|banado|create|generate|tayyar|chahiye)\b[^.;\n]{0,40}\b(question papers?|worksheets?|quiz(zes)?|lesson plans?)\b|प्रश्न\s?पत्र|वर्कशीट|पाठ\s?योजना|क्विज़|एजेंट/i,
    read_github_repo: /\b(github|repo|repository|code)\b|github\.com\/|गिटहब|कोड/i,
    forget: /\b(forget|bhool\w*|hatao|hata do|delete|remove)\b|भूल|हटा|मिटा/i,
    correct_memory: /\b(galat|wrong|correct that|sudhar\w*|badal\w*|nahi,? (ye|wo|mera|meri))\b|गलत|सुधार|बदल/i
  };


  /**
   * @param {string} text  the owner's message
   * @param {string[]} names  every tool currently available
   * @param {{core?: string[], max?: number}} [opts]
   * @returns {string[]} the subset to send (sorted by the caller's own order)
   */
  function select(text, names, opts = {}) {
    // `KNOWN` is the only vocabulary this module understands. A name outside it
    // is not one of Jenni's tools, so it is never sent.
    const known = (name) => (opts.core || CORE).includes(name) || Object.prototype.hasOwnProperty.call(OPTIONAL, name);
    const all = (names || []).filter((n) => n && known(n));
    if (!all.length) return [];
    const core = (opts.core || CORE).filter((n) => all.includes(n));
    const t = String(text || '');
    // A very long ask is exactly where a narrow guess goes wrong.
    if (t.length > 400) return all;

    const picks = new Set(core);
    let matched = 0;
    Object.entries(OPTIONAL).forEach(([name, re]) => {
      if (!all.includes(name) || !re.test(t)) return;
      picks.add(name);
      matched += 1;
    });

    // A clear task/deadline signal with no other topic: core is exactly right.
    // ("kal ki worksheet check karni hai" — no deliverable is being asked for.)
    if (!matched && TASK_RE.test(t)) return core;

    // Nothing recognisable: do not pretend to be smart, send the whole box.
    if (!matched) return all;

    const out = all.filter((n) => picks.has(n));
    // Two tools is not a toolbox — when the match is that narrow, send all.
    return out.length >= (opts.min || 3) ? out : all;
  }

  /** Rough token estimate for the schema block actually being sent. */
  function estimate(text, names, opts) {
    return Math.round(JSON.stringify(select(text, names, opts)).length / 4);
  }

  return { CORE, OPTIONAL, TASK_RE, select, estimate };
});
