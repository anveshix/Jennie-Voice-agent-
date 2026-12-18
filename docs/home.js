/**
 * Home — what Jenni shows when the chat is empty.
 *
 * It used to be one small mark and the word "Boliye". Now it is a real start
 * screen: a greeting for the time of day, one large living voice orb (tap =
 * talk), a row of status pills that are also shortcuts, six one-tap starters
 * for everyday school work, and — in the Android app — the floating bubble and
 * home-screen widget switches.
 *
 * buildModel() is pure (no DOM, no clock of its own) so it can be tested;
 * render() turns a model into DOM and reports taps through one callback.
 * Every label is bilingual: Hindi first, English in brackets.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_HOME = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* Starters fill the message box and wait — they never send on their own,
     because each one still needs the details only the owner knows. */
  const ACTIONS = [
    { id: 'notice', hi: 'सूचना', en: 'Notice', fill: 'Notice banao: ', icon: 'notice' },
    { id: 'lesson', hi: 'पाठ योजना', en: 'Lesson plan', fill: 'Lesson plan banao — class , subject , topic ', icon: 'lesson' },
    { id: 'paper', hi: 'प्रश्न पत्र', en: 'Question paper', fill: 'Question paper banao — class , subject , chapter , total marks ', icon: 'paper' },
    { id: 'letter', hi: 'पत्र / आवेदन', en: 'Letter', fill: 'Letter likho: ', icon: 'letter' },
    { id: 'remind', hi: 'याद दिलाओ', en: 'Reminder', fill: 'Yaad dilana ', icon: 'remind' },
    { id: 'remember', hi: 'याद रखो', en: 'Remember', fill: 'Yaad rakho: ', icon: 'remember' }
  ];

  const TIPS = [
    { hi: '“Jenni, kal subah 10 baje SA1 report yaad dilana” — बोलकर रिमाइंडर', en: 'Set a reminder by voice' },
    { hi: '“lock karo” बोलते ही Jenni बंद', en: 'Say “lock karo” to lock' },
    { hi: 'Bubble को किसी भी ऐप पर टैप करें, बोलें, फिर “Jenni से करवाओ”', en: 'Talk from any app' },
    { hi: '“ise hamesha yaad rakho” — अस्थायी बात पक्की याद बन जाती है', en: 'Make a note permanent' }
  ];

  const DAYS_HI = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
  const MONTHS_HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];

  function greeting(hour) {
    const h = Number(hour);
    if (h >= 4 && h < 12) return { hi: 'सुप्रभात', en: 'Good morning' };
    if (h >= 12 && h < 17) return { hi: 'नमस्ते', en: 'Good afternoon' };
    if (h >= 17 && h < 22) return { hi: 'शुभ संध्या', en: 'Good evening' };
    return { hi: 'नमस्ते', en: 'Hello' };
  }

  function dateLine(d) {
    return DAYS_HI[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS_HI[d.getMonth()];
  }

  /**
   * ctx: { now: Date, hasKey, provider, pinOn, memoryCount, pending, drafts,
   *        native: { available, running, overlay, widgets,
   *                  phone: { step }, phoneLog: [{ at, what, done }] | null } }
   */
  function buildModel(ctx) {
    const c = ctx || {};
    const now = c.now instanceof Date ? c.now : new Date(0);
    const pills = [];
    pills.push(c.hasKey
      ? { id: 'setup', tone: 'ok', text: (c.provider || 'AI') + ' जुड़ा', en: 'connected' }
      : { id: 'setup', tone: 'warn', text: 'API key डालें', en: 'add key' });
    pills.push(c.pinOn
      ? { id: 'security', tone: 'ok', text: 'PIN लॉक', en: 'PIN on' }
      : { id: 'security', tone: 'warn', text: 'PIN लगाएँ', en: 'set a PIN' });
    const mem = Math.max(0, Number(c.memoryCount) || 0);
    pills.push({ id: 'memory', tone: '', text: mem + ' यादें', en: mem === 1 ? 'memory' : 'memories' });
    if (Number(c.pending) > 0) pills.push({ id: 'waiting', tone: 'warn', text: c.pending + ' रुके काम', en: 'pending' });
    if (Number(c.drafts) > 0) pills.push({ id: 'drafts', tone: '', text: c.drafts + ' ड्राफ़्ट', en: 'drafts' });

    const n = c.native || {};
    let bubble = null;
    if (n.available) {
      bubble = {
        running: Boolean(n.running),
        needsPermission: !n.overlay,
        title: n.running ? 'Bubble चालू है' : 'हर ऐप के ऊपर Jenni',
        en: n.running ? 'Floating bubble is on' : 'Floating bubble',
        body: n.running
          ? 'किसी भी ऐप में bubble टैप करें और बोलें। बंद करना हो तो उसे नीचे ✕ पर खींचें।'
          : 'एक छोटा bubble जो हर ऐप के ऊपर रहता है — टैप करें, बोलें, काम Jenni को दें।',
        button: n.running ? 'बंद करें (Turn off)' : (n.overlay ? 'चालू करें (Turn on)' : 'अनुमति दें (Allow)'),
        widget: Boolean(n.widgets)
      };
    }
    const phone = n.available ? phoneCard(n.phone, n.phoneLog) : null;
    const tipIndex = Math.abs(Math.floor(now.getTime() / 3600000)) % TIPS.length;
    return {
      greet: greeting(now.getHours()),
      date: dateLine(now),
      voiceReady: Boolean(c.hasKey),
      pills,
      actions: ACTIONS.slice(),
      bubble,
      phone,
      tip: TIPS[tipIndex]
    };
  }

  /*
   * Phone control (हाथ) card. Its buttons only open setup screens, show the
   * history or switch it off — nothing on this page can drive the phone.
   * `phone.step` comes from JENNI_NATIVE.phoneStep().
   */
  const PHONE = {
    unsupported: { title: 'फ़ोन कंट्रोल उपलब्ध नहीं', en: 'Phone control needs Android 13+',
      body: 'आवाज़ से फ़ोन चलाने के लिए Android 13 या नया चाहिए, ताकि सिर्फ़ आपकी जाँची हुई आवाज़ पर काम हो।', buttons: [] },
    ownMic: { title: 'फ़ोन कंट्रोल बंद रहेगा', en: 'Phone control stays off',
      body: 'इस फ़ोन की speech service अपना अलग mic खोलती है, इसलिए शब्दों को आपकी आवाज़ से जोड़ा नहीं जा सकता। सुरक्षा के लिए यह बंद रहेगा।',
      buttons: [{ id: 'off', text: 'सेटिंग हटाएँ (Remove)' }] },
    setup: { title: 'आवाज़ से फ़ोन चलाएँ', en: 'Control the phone by voice',
      body: 'bubble का ✋ दबाकर बोलें — “WhatsApp खोलो”, “पीछे जाओ”, “स्क्रीन पढ़ो”। सिर्फ़ आपकी आवाज़ पर, हर बार आपके टैप से। सेटअप: सहमति, स्क्रीन लॉक, 5 वाक्य।',
      buttons: [{ id: 'setup', text: 'सेट करें (Set up)', primary: true }] },
    lock: { title: 'स्क्रीन लॉक चाहिए', en: 'Screen lock needed',
      body: 'फ़ोन का स्क्रीन लॉक हट गया है। लॉक लगाए बिना फ़ोन कंट्रोल काम नहीं करेगा।',
      buttons: [{ id: 'setup', text: 'फिर से सेट करें (Set up again)', primary: true }, { id: 'off', text: 'बंद करें (Turn off)' }] },
    service: { title: 'एक स्विच बाकी', en: 'One switch left',
      body: 'Settings → Accessibility → “Jenni हाथ” चालू करें। स्विच धूसर हो तो App info → ⋮ → “Allow restricted settings” दबाएँ, फिर लौटें।',
      buttons: [{ id: 'access', text: 'Accessibility खोलें (Open)', primary: true }, { id: 'info', text: 'App info' }, { id: 'off', text: 'बंद करें (Turn off)' }] },
    starting: { title: 'फ़ोन कंट्रोल चालू हो रहा है', en: 'Starting phone control',
      body: 'स्विच चालू है, सेवा जुड़ रही है। bubble चालू रखें; कुछ सेकंड बाद ✋ दिखेगा।',
      buttons: [{ id: 'access', text: 'Accessibility खोलें (Open)' }, { id: 'off', text: 'बंद करें (Turn off)' }] },
    ready: { title: 'फ़ोन कंट्रोल चालू', en: 'Phone control is on',
      body: 'bubble टैप करें → ✋ हाथ → बोलें। भेजना, कॉल, डिलीट जैसे कदम पर “हाँ” टैप माँगा जाएगा। बैंक/UPI ऐप, Settings और पासवर्ड/OTP बॉक्स पर Jenni कभी नहीं जाती।',
      buttons: [{ id: 'log', text: 'इतिहास (History)' }, { id: 'off', text: 'बंद करें (Turn off)' }] }
  };

  function phoneCard(phone, log) {
    const step = phone && PHONE[phone.step] ? phone.step : null;
    if (!step) return null;
    const card = Object.assign({ step }, PHONE[step]);
    card.buttons = card.buttons.slice();
    if (Array.isArray(log)) {
      card.log = log.slice(-10).reverse().map((e) => ({
        when: Number(e && e.at) || 0,
        what: String((e && e.what) || '').slice(0, 120),
        done: Boolean(e && e.done)
      }));
      if (card.log.length) card.buttons.push({ id: 'clear', text: 'इतिहास मिटाएँ (Clear)' });
    }
    return card;
  }

  function clock(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  /* ── rendering ──────────────────────────────────────────────────────────── */

  const ICONS = {
    notice: '<path d="M4 10v4h3l6 4V6L7 10H4Z"/><path d="M16 9.5a4 4 0 0 1 0 5"/><path d="M18.5 7a7.5 7.5 0 0 1 0 10"/>',
    lesson: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5Z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 1 1.5 1.5Z"/>',
    paper: '<path d="M6.5 3.5h7L18 8v11a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19V4.9a1.4 1.4 0 0 1 1.5-1.4Z"/><path d="M8.5 12h7M8.5 15.5h5"/><path d="M13 3.5V8h4.5"/>',
    letter: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>',
    remind: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    remember: '<path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.3A3 3 0 0 0 7 17.5a2.5 2.5 0 0 0 5 .5V5.5A1.5 1.5 0 0 0 9 4.5Z"/><path d="M15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.3 3 3 0 0 1-2.5 4.7 2.5 2.5 0 0 1-5 .5"/>',
    hand: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11V5a1.5 1.5 0 0 1 3 0v6"/><path d="M14 11V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5A5.5 5.5 0 0 1 6 17.3L4.5 14.5a1.5 1.5 0 0 1 2.6-1.5L8 14.5"/>',
    bubble: '<circle cx="12" cy="12" r="8"/><path d="M9 10.5v3M12 9v6M15 10.5v3"/>',
    widget: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="7" rx="1.5"/>'
  };
  const svg = (name) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function html(model) {
    const m = model;
    const pills = m.pills.map((p) => '<button type="button" class="home__pill' + (p.tone ? ' is-' + p.tone : '')
      + '" data-home="pill" data-id="' + esc(p.id) + '"><span class="home__pillDot" aria-hidden="true"></span>'
      + esc(p.text) + ' <small>(' + esc(p.en) + ')</small></button>').join('');
    const actions = m.actions.map((a) => '<button type="button" class="home__card" data-home="action" data-id="' + esc(a.id) + '">'
      + '<span class="home__cardIcon">' + svg(a.icon) + '</span>'
      + '<span class="home__cardText"><strong>' + esc(a.hi) + '</strong><small>' + esc(a.en) + '</small></span></button>').join('');
    let bubble = '';
    if (m.bubble) {
      const b = m.bubble;
      bubble = '<section class="home__native' + (b.running ? ' is-on' : '') + '" aria-label="Floating bubble">'
        + '<div class="home__nativeHead"><span class="home__nativeIcon">' + svg('bubble') + '</span>'
        + '<span><strong>' + esc(b.title) + '</strong><small>' + esc(b.en) + '</small></span></div>'
        + '<p>' + esc(b.body) + '</p>'
        + '<div class="home__nativeRow"><button type="button" class="btn btn--small' + (b.running ? '' : ' btn--primary') + '" data-home="bubble">' + esc(b.button) + '</button>'
        + (b.widget ? '<button type="button" class="btn btn--small" data-home="widget">' + svg('widget') + ' Widget जोड़ें (Add widget)</button>' : '')
        + '</div></section>';
    }
    let phone = '';
    if (m.phone) {
      const p = m.phone;
      const log = p.log
        ? (p.log.length
          ? '<ul class="home__log">' + p.log.map((e) => '<li><time>' + esc(clock(e.when)) + '</time> ' + (e.done ? '✓ ' : '✕ ') + esc(e.what) + '</li>').join('') + '</ul>'
          : '<p class="home__log">पिछले 24 घंटे में कुछ नहीं (Nothing in the last 24 hours)</p>')
        : '';
      phone = '<section class="home__native' + (p.step === 'ready' ? ' is-on' : '') + '" aria-label="Phone control">'
        + '<div class="home__nativeHead"><span class="home__nativeIcon">' + svg('hand') + '</span>'
        + '<span><strong>' + esc(p.title) + '</strong><small>' + esc(p.en) + '</small></span></div>'
        + '<p>' + esc(p.body) + '</p>' + log
        + (p.buttons.length ? '<div class="home__nativeRow">' + p.buttons.map((b) => '<button type="button" class="btn btn--small'
          + (b.primary ? ' btn--primary' : '') + '" data-home="phone" data-id="' + esc(b.id) + '">' + esc(b.text) + '</button>').join('') + '</div>' : '')
        + '</section>';
    }
    return '<div class="home__hello"><p class="home__date">' + esc(m.date) + '</p>'
      + '<h2 class="home__greet">' + esc(m.greet.hi) + ' <span>(' + esc(m.greet.en) + ')</span></h2></div>'
      + '<button type="button" class="home__orb' + (m.voiceReady ? '' : ' is-idle') + '" data-home="voice" aria-label="टैप करके बोलिए (Tap to speak)">'
      + '<span class="home__halo" aria-hidden="true"></span><span class="home__halo home__halo--2" aria-hidden="true"></span>'
      + '<span class="home__core" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span></button>'
      + '<p class="home__cta">टैप करके बोलिए <span>(Tap to speak)</span></p>'
      + '<div class="home__pills">' + pills + '</div>'
      + '<h3 class="home__label">जल्दी शुरू करें <span>(Quick start)</span></h3>'
      + '<div class="home__grid">' + actions + '</div>'
      + bubble
      + phone
      + '<p class="home__tip"><span aria-hidden="true">💡</span> ' + esc(m.tip.hi) + ' <small>(' + esc(m.tip.en) + ')</small></p>';
  }

  /**
   * Paint `model` into `rootEl`. `on(kind, id)` gets every tap:
   *   on('voice') · on('pill', 'setup') · on('action', 'notice') · on('bubble') · on('widget')
 *   on('phone', 'setup' | 'access' | 'info' | 'log' | 'clear' | 'off')
   * The click listener is attached once per element, however often it is repainted.
   */
  function render(rootEl, model, on) {
    if (!rootEl || !model) return;
    rootEl.innerHTML = html(model);
    rootEl.__jenniHomeOn = on;
    if (rootEl.__jenniHomeWired) return;
    rootEl.__jenniHomeWired = true;
    rootEl.addEventListener('click', (event) => {
      const el = event.target && event.target.closest ? event.target.closest('[data-home]') : null;
      if (!el || !rootEl.contains(el)) return;
      const cb = rootEl.__jenniHomeOn;
      if (typeof cb === 'function') cb(el.getAttribute('data-home'), el.getAttribute('data-id') || '');
    });
  }

  function actionById(id) {
    return ACTIONS.find((a) => a.id === id) || null;
  }

  return { ACTIONS, TIPS, PHONE, phoneCard, greeting, dateLine, buildModel, html, render, actionById };
});
