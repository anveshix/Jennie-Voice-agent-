/**
 * The owner's own words. Speech recognisers (Web Speech, Whisper) mangle acronyms
 * and school terms: "यू डाइस", "सीबीएसई", "SA one". Two uses:
 *   PROMPT  — a bias string for Whisper-style `prompt` fields and Gemini transcription;
 *   fix()   — a deterministic repair of the transcript the browser recogniser returns.
 * Only acronyms and fixed official terms are repaired; ordinary Hindi is never touched.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_VOCAB = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TERMS = ['UDISE', 'CBSE', 'NCERT', 'SA1', 'SA2', 'PGT', 'APAAR', 'Jenni', 'परिपत्र', 'सूचना', 'पाठ योजना'];
  /* The school's own UDISE and town help the recogniser, but they come from the
     School profile on the device, so this public file names no school. */
  const termsFor = (owner) => {
    const o = owner || {};
    const extra = [o.udise ? 'UDISE ' + o.udise : '', ...String(o.place || '').split(/[,;]/)].map((t) => t.trim()).filter(Boolean);
    return TERMS.filter((t) => !(o.udise && t === 'UDISE')).concat(extra);
  };
  const promptFor = (owner) => 'Hindi-English school talk. Terms: ' + termsFor(owner).join(', ') + '.';
  const PROMPT = promptFor();

  const RULES = [
    [/(?:\bu[\s.-]*dise\b|\byou[\s-]*dise\b|यू[\s-]*डाइस|यूडाइस|उडाइस|यू[\s-]*डाईस)/gi, 'UDISE'],
    [/(?:\bc[\s.-]*b[\s.-]*s[\s.-]*e\b|सी[\s-]*बी[\s-]*एस[\s-]*ई)/gi, 'CBSE'],
    [/(?:\bn[\s.-]*c[\s.-]*e[\s.-]*r[\s.-]*t\b|एन[\s-]*सी[\s-]*ई[\s-]*आर[\s-]*टी)/gi, 'NCERT'],
    [/(?:\bs[\s.-]*a[\s-]*(?:1|one|won)\b|एस[\s-]*ए[\s-]*(?:वन|1|१))/gi, 'SA1'],
    [/(?:\bs[\s.-]*a[\s-]*(?:2|two|to)\b|एस[\s-]*ए[\s-]*(?:टू|2|२))/gi, 'SA2'],
    [/(?:\bp[\s.-]*g[\s.-]*t\b|पी[\s-]*जी[\s-]*टी)/gi, 'PGT']
  ];

  function fix(text) {
    return RULES.reduce((out, [re, to]) => out.replace(re, to), String(text || ''));
  }

  return { TERMS, PROMPT, termsFor, promptFor, fix };
});
