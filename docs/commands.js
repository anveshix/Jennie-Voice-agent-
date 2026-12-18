/**
 * Jenni commands — the things the owner says that have exactly one meaning and
 * need no model: lock the app, remember this (for now / for always), forget
 * that, what do you remember, what time is it, open drafts, start a new chat.
 *
 * One parser serves typed text and voice transcripts alike, in Hinglish and in
 * Devanagari, in both word orders Hindi uses:
 *   "yaad rakho kal staff meeting 10 baje"   (verb first, as English does)
 *   "कल स्टाफ मीटिंग 10 बजे है, याद रखना"     (verb last, as Hindi does)
 *
 * Answered locally they cost no tokens, work offline, and reply in a few
 * milliseconds — which is what makes a voice agent feel like it listens.
 * Pure: returns an intent; the caller performs it.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_COMMANDS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEVA = /[ऀ-ॿ]/;

  /* "Jenni, …", "ok Jenni …", "जेनी, …" and "please / zara / कृपया" carry no meaning. */
  const WAKE = /^(?:(?:hey|hi|hello|ok|okay|oye|suno|ओके|हे|सुनो)\s+)?(?:jenni|jenny|jennie|jeni|जेनी|जैनी|जेन्नी)\b[\s,:!.।-]*/i;
  const WAKE_DEVA = /^(?:(?:ओके|हे|सुनो)\s+)?(?:जेनी|जैनी|जेन्नी)[\s,:!.।-]*/;
  const POLITE = /^(?:please|pls|plz|zara|jara|kripya|ज़रा|जरा|कृपया|प्लीज़?)[\s,]+/i;

  function strip(text) {
    let s = String(text || '').replace(/\s+/g, ' ').trim();
    for (let i = 0; i < 3; i += 1) {
      const before = s;
      s = s.replace(WAKE_DEVA, '').replace(WAKE, '').replace(POLITE, '').trim();
      if (s === before) break;
    }
    return s;
  }

  /* lowercase, drop end punctuation (Hindi danda included) — keep inner text as said */
  const tidy = (s) => String(s || '').replace(/[\s.!।?,;:]+$/u, '').trim();
  const low = (s) => tidy(s).toLowerCase();

  /* ── the phrase bank ──────────────────────────────────────────────────── */

  const REMEMBER = '(?:yaad\\s+rakh(?:o|na|iye|iyega|enge)?|yaad\\s+kar\\s+lo|remember(?:\\s+that)?|note\\s+kar(?:o|\\s+lo|\\s+lena)?|याद\\s+रख(?:ो|ना|िए|िये|ियेगा|ें|लो|\\s+लो|\\s+लेना)?|नोट\\s+कर(?:ो|\\s+लो|\\s+लेना)?)';
  const FORGET = '(?:bhool\\s+ja(?:o|na|iye)?|bhul\\s+ja(?:o|na)?|forget(?:\\s+that|\\s+about)?|hata\\s+do|मिटा\\s+दो|भूल\\s+जा(?:ओ|ना|इए|िए)?|भुला\\s+दो)';
  const REMIND = '(?:yaad\\s+dila(?:na|o|iyega|iye)?|remind\\s+me(?:\\s+to)?|reminder\\s+(?:laga(?:o|\\s+do)|set\\s+kar(?:o|\\s+do))|याद\\s+दिला(?:ना|ओ|इएगा|इए|ियेगा)?|रिमाइंडर\\s+लगा(?:ओ|\\s+दो))';
  const FOR_NOW = '(?:abhi\\s+ke\\s+liye|filhal|fillhal|is\\s+session\\s+(?:me|mein|ke\\s+liye)|aaj\\s+ke\\s+liye|thodi\\s+der\\s+ke\\s+liye|for\\s+now|temporarily|just\\s+for\\s+now|अभी\\s+के\\s+लिए|फिलहाल|फ़िलहाल|आज\\s+के\\s+लिए|थोड़ी\\s+देर\\s+के\\s+लिए)';
  const ALWAYS = '(?:hamesha|hamesha\\s+ke\\s+liye|permanently|forever|always|pakka|हमेशा(?:\\s+के\\s+लिए)?|पक्का)';
  const THIS = '(?:ise|isko|ye|yeh|yah|this|it|that|इसे|इसको|ये|यह|वो|वह)';

  const re = (src, flags) => new RegExp(src, flags || 'iu');

  const RULES = [
    /* lock — the voice can lock the app; it can never unlock it (see README) */
    { intent: 'lock', re: re('^(?:(?:app|jenni|phone|screen)\\s+)?(?:lock|lok)\\s*(?:kar(?:o|\\s+do|do|\\s+dijiye)?|now|it|ho\\s+jao)?$|^(?:lock\\s+(?:the\\s+)?app|band\\s+karke\\s+lock\\s+karo)$|^(?:ऐप\\s+)?लॉक\\s*(?:करो|कर\\s+दो|कर\\s+दीजिए)?$') },

    { intent: 'help', re: re('^(?:help|madad|commands?|kya\\s+kya\\s+kar\\s+sakti\\s+ho|tum\\s+kya\\s+kar\\s+sakti\\s+ho|what\\s+can\\s+you\\s+do|kaise\\s+use\\s+kare|मदद|हेल्प|(?:तुम\\s+)?क्या[\\s-]+क्या\\s+कर\\s+सकती\\s+हो|तुम\\s+क्या\\s+कर\\s+सकती\\s+हो)$') },

    { intent: 'recall', re: re('^(?:tumhe\\s+|tumko\\s+|aapko\\s+)?(?:kya\\s+(?:kya\\s+)?yaad\\s+hai|what\\s+do\\s+you\\s+remember(?:\\s+about\\s+me)?|memory\\s+(?:dikhao|batao|show)|show\\s+(?:me\\s+)?(?:your\\s+)?memory|(?:तुम्हें\\s+|तुमको\\s+|आपको\\s+)?क्या(?:\\s+क्या)?\\s+याद\\s+है|मेमोरी\\s+(?:दिखाओ|बताओ))$') },

    { intent: 'session-clear', re: re('^(?:(?:temporary|short[\\s-]?term|session|abhi\\s+wali|abhi\\s+ki)\\s+(?:memory|baatein|baaten|baate|yaadein)\\s+(?:saaf|clear|khatam|delete)\\s*(?:kar(?:o|\\s+do)?)?|clear\\s+(?:the\\s+)?(?:session|temporary|short[\\s-]?term)\\s+memory|(?:is|iss)\\s+session\\s+ki\\s+(?:baatein|baaten|baate)\\s+(?:bhool\\s+jao|bhul\\s+jao|saaf\\s+karo|clear\\s+karo|mita\\s+do)|इस\\s+सेशन\\s+की\\s+बातें\\s+(?:भूल\\s+जाओ|मिटा\\s+दो)|अभी\\s+वाली\\s+बातें\\s+(?:भूल\\s+जाओ|मिटा\\s+दो)|अस्थायी\\s+(?:मेमोरी|याद)\\s+(?:साफ़?|मिटा)\\s*(?:करो|दो)?)$') },

    { intent: 'forget-all', re: re('^(?:sab\\s*kuch|sab|everything|saari\\s+memory|puri\\s+memory|सब\\s*कुछ|सब|सारी\\s+(?:बातें|मेमोरी))\\s+' + FORGET + '$') },

    { intent: 'new-chat', re: re('^(?:naya\\s+chat|nayi\\s+chat|new\\s+chat|chat\\s+(?:saaf|clear)\\s*(?:kar(?:o|\\s+do)?)?|clear\\s+(?:the\\s+)?chat|नई\\s+चैट|नया\\s+चैट|चैट\\s+साफ़?\\s*(?:करो|कर\\s+दो)?)(?:\\s+(?:shuru\\s+karo|karo|start|शुरू\\s+करो))?$') },

    { intent: 'undo', re: re('^(?:undo(?:\\s+that)?|wapas\\s+karo|pichla\\s+badlav\\s+wapas(?:\\s+karo)?|वापस\\s+करो|पिछला\\s+बदलाव\\s+वापस\\s+करो)$') },

    { intent: 'time', re: re('^(?:abhi\\s+|abhi\\s+ka\\s+|अभी\\s+)?(?:time\\s+batao|what\\s+time\\s+is\\s+it|samay\\s+batao|टाइम\\s+बताओ|समय\\s+बताओ|time\\s+kya\\s+(?:hai|hua)|kitne\\s+baje\\s+(?:hain|hai)|kya\\s+time\\s+(?:hai|hua)|what(?:\\s+is|\\x27s)?\\s+the\\s+time|samay\\s+kya\\s+hai|कितने\\s+बजे\\s+(?:हैं|है)|टाइम\\s+क्या\\s+(?:है|हुआ)|समय\\s+क्या\\s+है)$') },
    { intent: 'date', re: re('^(?:date\\s+batao|aaj\\s+(?:kya\\s+date|date\\s+kya|kaun\\s+si\\s+(?:date|tareekh|tarikh)|kaun\\s+sa\\s+din|kya\\s+din|kya\\s+tareekh|kya\\s+tarikh|ki\\s+date|ki\\s+tareekh)\\s*(?:hai)?|what(?:\\s+is|\\x27s)?\\s+(?:the\\s+)?(?:date|day)(?:\\s+today)?|today\\x27?s\\s+date|आज\\s+(?:क्या\\s+तारीख|कौन\\s+सी\\s+तारीख|क्या\\s+दिन|कौन\\s+सा\\s+दिन|की\\s+तारीख|क्या\\s+डेट)\\s*(?:है)?)$') }
  ];

  /* Screens the owner can ask for by name. Values are the app's route ids. */
  const SCREENS = [
    [/^(?:drafts?|draft|ड्राफ्ट|मसौदा|मसौदे)$/iu, 'drafts'],
    [/^(?:setup|settings?|setting|सेटिंग(?:्स)?|सेटअप)$/iu, 'setup'],
    [/^(?:drive|google\s+drive|ड्राइव)$/iu, 'drive'],
    [/^(?:intezaar|pending|waiting|approvals?|इंतज़ार|इंतजार)$/iu, 'waiting'],
    [/^(?:office|office\s+desk|ऑफिस)$/iu, 'office'],
    [/^(?:chat|चैट)$/iu, 'chat'],
    [/^(?:voice|awaaz|आवाज़|आवाज|वॉइस)$/iu, 'voice'],
    [/^(?:(?:mera|meri|my)\s+)?(?:profile|प्रोफ़ाइल|प्रोफाइल)$|^(?:मेरा|मेरी)\s+(?:प्रोफ़ाइल|प्रोफाइल)$/iu, 'profile']
  ];
  const OPEN = /^(?:(.+?)\s+(?:kholo|khol\s+do|open\s+karo|dikhao|par\s+jao|pe\s+jao|खोलो|खोल\s+दो|दिखाओ|पर\s+जाओ)|(?:open|go\s+to|show)\s+(?:the\s+)?(.+?))$/iu;

  function screenOf(name) {
    const n = tidy(name).replace(/\s+(?:screen|tab|page|section|स्क्रीन|टैब)$/iu, '');
    const hit = SCREENS.find(([rx]) => rx.test(n));
    return hit ? hit[1] : '';
  }

  /** Body cleanup after a verb has been cut away: "ki", "that", "कि" lead-ins, a dangling "aur". */
  const body = (s) => tidy(String(s || '')
    .replace(/^(?:ki|that|कि|के\s+बारे\s+में)\s+/iu, '')
    .replace(/^[\s:,-]+/, '')
    .replace(/[\s,]+(?:aur|and|or|और|तथा)$/iu, ''));

  /* "SMC meeting ka reminder lagao" → "SMC meeting" */
  const taskBody = (s) => body(s).replace(/\s+(?:ka|ki|ke|का|की|के)$/iu, '');

  /* "notice bana do aur ye yaad rakhna" is WORK with a reminder bolted on, not
     a note: an imperative to make/write/send something goes to the model, which
     does the work and can still save the note. "banana hai" (a task) is fine. */
  const WORK = /(?:^|\s)(?:banao|bana\s+do|bana\s+dijiye|likho|likh\s+do|bhejo|bhej\s+do|taiyar\s+karo|ready\s+karo|draft\s+karo|create|make|write|draft|prepare|send|generate|बनाओ|बना\s+दो|बना\s+दीजिए|लिखो|लिख\s+दो|भेजो|भेज\s+दो|तैयार\s+करो|तैयार\s+कर\s+दो)(?:\s|$|[,.।])/iu;
  const isWork = (text) => WORK.test(' ' + String(text || '') + ' ');

  /* Words that say nothing about WHICH memory: "the circular note", "principal wali baat". */
  const FILLER = new Set(['the', 'a', 'an', 'my', 'that', 'this', 'about', 'note', 'notes', 'memory', 'baat', 'baatein', 'wali', 'wala', 'wale', 'ki', 'ka', 'ke', 'ko', 'se', 'me', 'mein', 'wo', 'woh', 'ye', 'yeh',
    'वाली', 'वाला', 'बात', 'नोट', 'की', 'का', 'के', 'को', 'से', 'में', 'वो', 'यह', 'ये']);
  const words = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').split(/\s+/).filter(Boolean);

  /**
   * Does a remembered item match what the owner asked to forget? The whole phrase
   * as said, or else every meaningful word of it (in any order): "forget the
   * circular note" finds "principal wants circulars in PDF".
   */
  function matches(text, query) {
    const t = String(text || '').toLowerCase();
    const q = String(query || '').toLowerCase().trim();
    if (!q) return false;
    if (t.includes(q)) return true;
    const keys = words(q).filter((w) => !FILLER.has(w));
    if (!keys.length) return false;
    const have = words(t);
    return keys.every((k) => have.some((w) => w === k || (k.length >= 4 && w.startsWith(k)) || (w.length >= 4 && k.startsWith(w))));
  }

  /**
   * @returns {{intent:string, body?:string, screen?:string, lang:'hi'|'en'}|null}
   */
  function parse(raw) {
    const original = String(raw || '');
    const s = strip(original);
    if (!s || s.length > 400) return null;
    const lang = DEVA.test(s) ? 'hi' : 'en';
    const t = low(s);
    const question = /\?\s*$/.test(s);

    for (const rule of RULES) {
      if (rule.re.test(t)) {
        if (question && !['recall', 'help', 'time', 'date'].includes(rule.intent)) return null;
        return { intent: rule.intent, lang };
      }
    }
    if (question) return null;            // "yaad rakhoge?" is a question, not a command

    let m;
    /* "ise hamesha yaad rakho" — the last thing kept for now becomes permanent */
    if (re('^' + THIS + '\\s+' + ALWAYS + '\\s+' + REMEMBER + '$').test(t)) return { intent: 'promote', lang };

    /* short-term: "abhi ke liye yaad rakho X" / "X abhi ke liye yaad rakhna" */
    m = s.match(re('^' + FOR_NOW + '\\s+' + REMEMBER + '\\s*[:,-]?\\s*(.{3,})$'));
    if (!m) m = s.match(re('^' + REMEMBER + '\\s+' + FOR_NOW + '\\s*[:,-]?\\s*(.{3,})$'));
    if (!m) m = s.match(re('^(.{3,}?)[,\\s]+' + FOR_NOW + '\\s+' + REMEMBER + '$'));
    if (m) return isWork(m[1]) ? null : { intent: 'remember-session', body: body(m[1]), lang };

    /* reminders before "remember": "yaad dilana" contains "yaad" */
    /* verb first ("remind me to send …", "yaad dilana ki …"): the body names work to
       remember, so it is never mistaken for work to do now */
    m = s.match(re('^(?:mujhe\\s+|मुझे\\s+)?' + REMIND + '\\s*[:,-]?\\s*(.{3,})$'));
    if (!m) m = s.match(re('^(?:task\\s+add|add\\s+task|todo\\s*:|reminder\\s*:)\\s*[:,-]?\\s*(.{3,})$'));
    if (m) return { intent: 'task', body: taskBody(m[1]), lang };
    m = s.match(re('^(?:mujhe\\s+|मुझे\\s+)?(.{3,}?)[,\\s]+(?:ke\\s+(?:baare\\s+)?(?:me|mein)\\s+|के\\s+बारे\\s+में\\s+)?(?:mujhe\\s+|मुझे\\s+)?' + REMIND + '$'));
    if (m) return isWork(m[1]) ? null : { intent: 'task', body: taskBody(m[1]), lang };

    /* long-term: "(hamesha) yaad rakho X" / "X (hamesha) yaad rakhna" */
    m = s.match(re('^(?:' + ALWAYS + '\\s+)?' + REMEMBER + '(?:\\s+' + ALWAYS + ')?\\s*[:,-]?\\s*(.{3,})$'));
    if (!m) m = s.match(re('^(.{3,}?)[,\\s]+(?:' + THIS + '\\s+)?(?:' + ALWAYS + '\\s+)?' + REMEMBER + '$'));
    if (m && !/^(?:kya|kab|kaise|kyun|why|what|when|how|क्या|कब|कैसे|क्यों)(?:\s|$)/iu.test(m[1])) {
      return isWork(m[1]) ? null : { intent: 'remember', body: body(m[1]), lang };
    }

    /* forget: "bhool jao X" / "X bhool jao" */
    m = s.match(re('^' + FORGET + '\\s*[:,-]?\\s*(.{3,})$'));
    if (!m) m = s.match(re('^(.{3,}?)[,\\s]+(?:wali\\s+baat\\s+|wala\\s+|वाली\\s+बात\\s+)?' + FORGET + '$'));
    if (m) {
      const what = body(m[1].replace(/\s+(?:wali\s+baat|wala|wali|वाली\s+बात|वाला|वाली)$/iu, ''))
        .replace(/^(?:the|my|that|about|wo|woh|वो|वह)\s+/iu, '');
      return what ? { intent: 'forget', body: what, lang } : null;
    }

    /* open a screen */
    m = t.match(OPEN);
    if (m) {
      const screen = screenOf(m[1] || m[2]);
      if (screen) return { intent: 'open', screen, lang };
    }
    return null;
  }

  /* ── replies, in the language the owner used ──────────────────────────── */

  const HELP_EN = [
    'Main ye turant kar deti hoon, bina internet ke bhi:',
    '• "yaad rakho …" — hamesha ke liye yaad (permanent memory)',
    '• "abhi ke liye yaad rakho …" — sirf is session tak (temporary memory)',
    '• "ise hamesha yaad rakho" — temporary baat ko permanent banao',
    '• "kya yaad hai" · "… bhool jao" · "yaad dilana …" (task / reminder)',
    '• "lock karo" · "naya chat" · "drafts kholo" · "profile kholo" · "time kya hai"',
    'Baaki sab — notice, letter, lesson plan, question paper, result analysis, timetable — bas bol do, main bana dungi.'
  ].join('\n');
  const HELP_HI = [
    'ये काम मैं तुरंत कर देती हूँ, बिना इंटरनेट के भी:',
    '• "याद रखो …" — हमेशा के लिए (permanent memory)',
    '• "अभी के लिए याद रखो …" — सिर्फ़ इस सेशन तक (temporary memory)',
    '• "इसे हमेशा याद रखो" — अस्थायी बात को स्थायी बनाओ',
    '• "क्या याद है" · "… भूल जाओ" · "… याद दिलाना" (task / reminder)',
    '• "लॉक करो" · "नई चैट" · "ड्राफ्ट खोलो" · "प्रोफ़ाइल खोलो" · "कितने बजे हैं"',
    'बाकी सब — सूचना, पत्र, पाठ योजना, प्रश्न पत्र, परिणाम विश्लेषण, समय सारणी — बस बोलिए, मैं बना दूँगी।'
  ].join('\n');

  const T = {
    en: {
      help: HELP_EN,
      remember: (b) => `Yaad rakh liya, hamesha ke liye: "${b}"`,
      rememberSession: (b) => `Theek hai, sirf is session ke liye yaad rakha: "${b}". Lock ya band karne par mit jaayega — pakka rakhna ho to boliye "ise hamesha yaad rakho".`,
      promote: (b) => `Ab ye hamesha yaad rahega: "${b}"`,
      promoteNone: 'Abhi ke session me koi temporary baat nahi hai jise pakka karun.',
      task: (b, due) => `Task add kar diya: "${b}"${due ? ` — ${due}` : ''}. Samay par yaad dila dungi.`,
      forget: (b, n) => (n ? `Bhool gayi: "${b}" (${n} baat hatayi). Galti se hua ho to "undo" boliye.` : `"${b}" se judi koi baat yaad nahi thi.`),
      forgetAll: 'Sab kuch ek saath bhoolna bada kadam hai, isliye ye awaaz se nahi hota. Setup → Memory me jaakar ek-ek hatao, ya "Erase everything" dabao.',
      sessionClear: (n) => (n ? `Temporary memory saaf — ${n} baat hata di. Permanent memory waisi hi hai.` : 'Temporary memory pehle se khali hai.'),
      secret: 'Ye password / PIN / key jaisa lagta hai — aisi cheez main yaad nahi rakhti.',
      shortcoming: 'Ye main yaad nahi rakhungi — hum aapki taakat par kaam karte hain.',
      lockedNoPin: 'Lock lagane ke liye pehle PIN set karo: Setup → Security → PIN.',
      locking: 'Lock kar rahi hoon.',
      newChat: 'Naya chat shuru. Jo seekha tha wo yaad hai.',
      undo: (ok) => (ok ? 'Pichla badlav wapas kar diya.' : 'Wapas karne ko kuch nahi hai.'),
      open: (name) => `${name} khol diya.`,
      time: (v) => `Abhi ${v} baje hain.`,
      date: (v) => `Aaj ${v} hai.`
    },
    hi: {
      help: HELP_HI,
      remember: (b) => `याद रख लिया, हमेशा के लिए: "${b}"`,
      rememberSession: (b) => `ठीक है, सिर्फ़ इस सेशन के लिए याद रखा: "${b}"। लॉक या बंद करने पर मिट जाएगा — पक्का रखना हो तो कहिए "इसे हमेशा याद रखो"।`,
      promote: (b) => `अब ये हमेशा याद रहेगा: "${b}"`,
      promoteNone: 'अभी इस सेशन में कोई अस्थायी बात नहीं है जिसे पक्का करूँ।',
      task: (b, due) => `काम जोड़ दिया: "${b}"${due ? ` — ${due}` : ''}। समय पर याद दिला दूँगी।`,
      forget: (b, n) => (n ? `भूल गई: "${b}" (${n} बात हटाई)। गलती से हुआ हो तो "वापस करो" कहिए।` : `"${b}" से जुड़ी कोई बात याद नहीं थी।`),
      forgetAll: 'सब कुछ एक साथ भूलना बड़ा कदम है, इसलिए ये आवाज़ से नहीं होता। Setup → Memory में जाकर एक-एक हटाइए, या "Erase everything" दबाइए।',
      sessionClear: (n) => (n ? `अस्थायी मेमोरी साफ़ — ${n} बात हटा दी। स्थायी मेमोरी वैसी ही है।` : 'अस्थायी मेमोरी पहले से खाली है।'),
      secret: 'ये पासवर्ड / PIN / key जैसा लगता है — ऐसी चीज़ मैं याद नहीं रखती।',
      shortcoming: 'ये मैं याद नहीं रखूँगी — हम आपकी ताक़त पर काम करते हैं।',
      lockedNoPin: 'लॉक लगाने के लिए पहले PIN सेट कीजिए: Setup → Security → PIN।',
      locking: 'लॉक कर रही हूँ।',
      newChat: 'नई चैट शुरू। जो सीखा था वो याद है।',
      undo: (ok) => (ok ? 'पिछला बदलाव वापस कर दिया।' : 'वापस करने को कुछ नहीं है।'),
      open: (name) => `${name} खोल दिया।`,
      time: (v) => `अभी ${v} बजे हैं।`,
      date: (v) => `आज ${v} है।`
    }
  };

  function say(lang) { return T[lang === 'hi' ? 'hi' : 'en']; }

  /** "Abhi 9:05 baje" / "आज शनिवार, 13 दिसंबर 2026" — always IST, the owner's clock. */
  function clock(now, lang, tz) {
    const d = new Date(now || Date.now());
    const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
    const zone = tz || 'Asia/Kolkata';
    return {
      time: new Intl.DateTimeFormat(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d),
      date: new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d)
    };
  }

  return { matches, parse, strip, screenOf, say, clock, isWork, RULES };
});
