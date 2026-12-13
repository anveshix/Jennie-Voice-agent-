/* Commands Jenni answers on the phone, without the model — typed or spoken,
   Hinglish or Devanagari, verb first or verb last. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./docs/commands.js');

const is = (text, intent, extra = {}) => {
  const got = C.parse(text);
  assert.ok(got, `${text} → expected ${intent}, got null`);
  assert.equal(got.intent, intent, text);
  for (const [k, v] of Object.entries(extra)) assert.equal(got[k], v, `${text} → ${k}`);
};
const none = (text) => assert.equal(C.parse(text), null, text);

test('wake word and polite words are dropped', () => {
  assert.equal(C.strip('Jenni, please lock karo'), 'lock karo');
  assert.equal(C.strip('ok jenny zara drafts kholo'), 'drafts kholo');
  assert.equal(C.strip('जेनी, कृपया लॉक करो'), 'लॉक करो');
});

test('lock — by text or voice, both scripts', () => {
  for (const t of ['lock', 'lock karo', 'Jenni lock karo', 'app lock kar do', 'lock the app', 'लॉक करो', 'जेनी लॉक करो']) is(t, 'lock');
  none('lock kaise karte hain?');
});

test('permanent memory, both word orders', () => {
  is('yaad rakho ki principal ko circular PDF me chahiye', 'remember', { body: 'principal ko circular PDF me chahiye', lang: 'en' });
  is('remember that board practicals start on 2 Feb', 'remember', { body: 'board practicals start on 2 Feb' });
  is('कल स्टाफ मीटिंग 10 बजे है, याद रखना', 'remember', { lang: 'hi' });
  is('hamesha yaad rakhna: Sharma sir Tuesday ko free nahi hote', 'remember');
  none('yaad rakhoge?');
  none('kya yaad rakhna hai');
});

test('temporary memory and promoting it', () => {
  is('abhi ke liye yaad rakho ki room 12 me exam hai', 'remember-session', { body: 'room 12 me exam hai' });
  is('yaad rakho abhi ke liye: invigilation duty 3rd period', 'remember-session');
  is('आज के लिए याद रखो कि बस 2 बजे आएगी', 'remember-session', { lang: 'hi' });
  is('ise hamesha yaad rakho', 'promote');
  is('इसे हमेशा याद रखो', 'promote');
});

test('reminders become tasks, and the body names the work', () => {
  is('kal 10 baje SMC meeting ka reminder lagao', 'task', { body: 'kal 10 baje SMC meeting' });
  is('mujhe yaad dilana ki parso CBSE LOC upload karna hai', 'task', { body: 'parso CBSE LOC upload karna hai' });
  is('remind me to send the CBSE circular tomorrow at 9', 'task', { body: 'send the CBSE circular tomorrow at 9' });
  is('परसों LOC अपलोड करना है, याद दिलाना', 'task', { lang: 'hi' });
});

test('forget, by meaning', () => {
  is('bhool ja principal wali baat', 'forget', { body: 'principal' });
  is('forget the circular note', 'forget', { body: 'circular note' });
  is('प्रिंसिपल वाली बात भूल जाओ', 'forget', { body: 'प्रिंसिपल' });
  is('sab kuch bhool jao', 'forget-all');
  is('is session ki baatein bhool jao', 'session-clear');
  assert.ok(C.matches('Principal wants circulars in PDF', 'circular note'));
  assert.ok(C.matches('principal prefers short circulars', 'principal'));
  assert.ok(!C.matches('room 12 exam', 'circular note'));
  assert.ok(!C.matches('anything', 'the note'), 'a query of only filler words matches nothing');
});

test('screens, time, date, undo, new chat, help, recall', () => {
  is('drafts kholo', 'open', { screen: 'drafts' });
  is('settings kholo', 'open', { screen: 'setup' });
  is('सेटिंग खोलो', 'open', { screen: 'setup' });
  is('open drive', 'open', { screen: 'drive' });
  for (const t of ['abhi time kya hai?', 'kitne baje hain', 'what time is it', 'कितने बजे हैं']) is(t, 'time');
  for (const t of ['aaj kaun si date hai', 'aaj kya din hai', "what's the date today", 'आज क्या तारीख है']) is(t, 'date');
  is('undo', 'undo');
  is('naya chat', 'new-chat');
  is('help', 'help');
  for (const t of ['kya yaad hai?', 'tumhe kya yaad hai', 'क्या याद है']) is(t, 'recall');
});

test('real work always goes to the model, never to a command', () => {
  for (const t of [
    'class 11 accountancy ka question paper banao',
    'principal ko leave application likho',
    'substitution chart bana do kal ke liye',
    'kal ki meeting ka notice bana do, aur ye yaad rakhna',
    'kal ki meeting ka notice bana do, aur ye yaad dilana',
    'what is GST?',
    'प्रधानाचार्य को अवकाश हेतु आवेदन लिखो',
    'parents ko PTM ka message bhejo aur yaad rakhna'
  ]) none(t);
});

test('replies follow the language spoken', () => {
  assert.match(C.say('hi').help, /याद रखो/);
  assert.match(C.say('en').help, /yaad rakho/);
  assert.match(C.say('en').task('SMC meeting', '2026-12-14'), /2026-12-14/);
  assert.match(C.say('en').forgetAll, /Setup/, 'a voice wipe of all memory is refused');
  const clock = C.clock(Date.UTC(2026, 11, 13, 4, 30), 'en', 'Asia/Kolkata');
  assert.match(clock.time, /10:00/);
});
