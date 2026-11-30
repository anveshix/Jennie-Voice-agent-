/**
 * Instant answers for the voice loop.
 *
 * A voice agent that takes 2 seconds to say "haan sir" feels broken even if the
 * model is fine. Greetings, acknowledgements and stop-ish phrases have exactly
 * one sensible answer, so they are answered locally in a few milliseconds — no
 * network, no token cost, no waiting. Anything with real content goes to the
 * model.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_FAST = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* Normalise: lowercase, strip punctuation, collapse whitespace.
     Devanagari vowel signs and anusvara/nukta are marks, not letters, so a
     letters-only filter silently breaks Hindi ("नमस्ते" became "नमस त" and no
     Hindi rule could ever match). Keep marks, and keep the ZWJ/ZWNJ that
     conjuncts use. */
  function norm(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s\u200c\u200d]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* Ordered: the first matching rule wins. `re` runs on the normalised text. */
  const RULES = [
    // The owner speaks Hinglish and Hindi, so every rule carries Devanagari forms.
    { id: 'greet', re: /^(?:hi|hello|hey|namaste|namaskar|salaam|good morning|gm|subah|shubh|jai shree krishna|ram ram|sat sri akal|oye|are|नमस्ते|नमस्कार|हैलो|हाय|गुड मॉर्निंग)$/, reply: 'Haan sir, ready hoon. Aap kaam boliye, main kar dungi.' },
    { id: 'greet-jenni', re: /^(?:hi|hello|hey|namaste|namaskar)? ?(?:jenni|jenny|jennie|जेनी)$/, reply: 'Haan sir, boliye — kya karna hai?' },
    { id: 'how-are-you', re: /^(?:kaise ho|kaisi ho|kaise hain|how are you|kya haal|kya haal hai|haal chaal|how do you do|कैसे हो|कैसी हो|कैसे हैं|क्या हाल)$/, reply: 'Bilkul theek hoon sir, aap bataiye — kya karna hai?' },
    { id: 'yes-sir', re: /^(?:haan|han|ha|yes|yeah|yep|ok|okay|theek|theek hai|thik hai|achha|sahi|bilkul|zaroor|haan sir|han sir|yes sir|done|hmm|hmmm|हाँ|हां|हाँ सर|हां सर|हाँ जी|ठीक|ठीक है|अच्छा|सही|बिल्कुल|ज़रूर)$/, reply: 'Ji sir, bataiye.' },
    { id: 'thanks', re: /^(?:thanks|thank you|thx|shukriya|dhanyavaad|dhanyawad|thanku|धन्यवाद|शुक्रिया|थैंक्स)$/, reply: 'Koi baat nahi sir. Aur kuch kaam ho to boliye.' },
    { id: 'ready', re: /^(?:ready|main ready hoon|sun rahi ho|sun rahi ho na|are you there|there|सुन रही हो|तैयार हो)$/, reply: 'Haan sir, sun rahi hoon — boliye.' },
    { id: 'stop', re: /^(?:ruko|ruk jao|ruk|bas|bas karo|chup|chup ho jao|stop|stop it|band karo|band kar do|रुको|रुक जाओ|बस|बस करो|चुप|चुप हो जाओ|बंद करो)$/, reply: '' },
    { id: 'wake', re: /^(?:hey jenni|hi jenni|jenni suno|jenni|जेनी सुनो|जेनी)$/, reply: 'Haan sir, boliye.' }
  ];

  /**
   * @returns {{id, reply}|null} null means "this needs the model".
   * A rule with an empty reply is a control word (stop) the caller handles.
   */
  function match(text) {
    const t = norm(text);
    if (!t || t.length > 40) return null;
    const words = t.split(' ').length;
    for (const rule of RULES) {
      if (rule.re.test(t)) return { id: rule.id, reply: rule.reply, words };
    }
    return null;
  }

  /** Convenience for the voice loop: only content-free turns get a free reply. */
  function quickReply(text) {
    const hit = match(text);
    return hit && hit.reply ? hit.reply : null;
  }

  return { norm, match, quickReply, RULES };
});
