/* Real school-office asks, in the words a teacher-principal actually uses.
   Each must reach the right skill (the expert instructions sent to the model),
   offer tools only when they help, and never be swallowed by a local command. */
const test = require('node:test');
const assert = require('node:assert/strict');
const BRAIN = require('./docs/brain.js');
const TOOLS = require('./docs/tools.js');
const CMD = require('./docs/commands.js');

const CASES = [
  // [ask, skill that must be chosen, tools offered?]
  ['Class 11 Accountancy ka chapter 3 recording of transactions ka lesson plan banao', 'lesson-plan', false],
  ['class 12 business studies ka 80 marks question paper banao CBSE pattern pe', 'question-paper', false],
  ['कक्षा 10 के लिए विज्ञान का प्रश्न पत्र बनाओ', 'question-paper', false],
  ['Accountancy unit test ka answer key aur marking scheme do', 'question-paper', false],
  ['Principal ko 2 din ki casual leave ki application likho', 'official-letter', false],
  ['प्रधानाचार्य को अवकाश हेतु आवेदन लिखो', 'official-letter', false],
  ['कल की स्टाफ मीटिंग की सूचना बनाओ', 'official-letter', false],
  ['parents ke liye PTM ka notice banao Saturday 10 baje', 'official-letter', true],
  ['Write a notice for staff meeting on Monday at 2 pm', 'official-letter', true],
  ['BEO office ko monthly report bhejni hai uska format banao', 'official-letter', false],
  ['Draft a mail to DEO about AI training workshop', 'official-letter', true],
  ['kal ke liye substitution chart bana do, Sharma sir absent hain', 'timetable-substitution', false],
  ['class 9 se 12 ka new time table banao 8 periods', 'timetable-substitution', true],
  ['आज दो शिक्षक अनुपस्थित हैं, अरेंजमेंट बना दो', 'timetable-substitution', false],
  ['CBSE ka naya circular padh ke batao kya karna hai LOC ke liye', 'cbse-compliance', true],
  ['APAAR ID generation ka status report banao block level ke liye', 'cbse-compliance', false],
  ['SA1 ke marks ka analysis karo aur weak students batao', 'result-analysis', false],
  ['Explain depreciation methods to class 11 in simple Hindi', 'commerce-tutor', false],
  ['aaj ka plan batao, kya pending hai', 'daily-planner', true]
];

test('every real ask reaches the right expert skill', () => {
  for (const [ask, skill] of CASES) {
    const ids = BRAIN.selectSkills(ask).map((s) => s.id);
    assert.ok(ids.includes(skill), `${ask} → wanted ${skill}, got [${ids}]`);
  }
});

test('"प्रश्न पत्र" is a question paper, not a letter', () => {
  const ids = BRAIN.selectSkills('कक्षा 12 का प्रश्न पत्र बनाओ').map((s) => s.id);
  assert.ok(ids.includes('question-paper'));
  assert.ok(!ids.includes('official-letter'), ids.join());
  assert.ok(BRAIN.selectSkills('प्रधानाचार्य को पत्र लिखो').some((s) => s.id === 'official-letter'));
});

test('tools are paid for only when the ask plausibly needs them', () => {
  for (const [ask, , tools] of CASES) assert.equal(TOOLS.needsTools(ask), tools, ask);
});

test('no real ask is mistaken for a phone command', () => {
  for (const [ask] of CASES) assert.equal(CMD.parse(ask), null, ask);
});

test('the skill instructions guard what matters in school work', () => {
  const by = Object.fromEntries(BRAIN.SKILLS.map((s) => [s.id, s.prompt]));
  assert.match(by['question-paper'], /adds up exactly to the maximum marks/);
  assert.match(by['question-paper'], /answer key/);
  assert.match(by['timetable-substitution'], /no teacher in two classes in one period/);
  assert.match(by['result-analysis'], /Never print individual student names/);
  assert.match(by['cbse-compliance'], /Never invent dates/);
});

test('reminders in her owner\'s words get real due dates', () => {
  const now = Date.UTC(2026, 11, 13, 4, 30);          // 13 Dec 2026, 10:00 IST
  assert.equal(BRAIN.parseDueDate('parso CBSE LOC upload karna hai', now), '2026-12-15');
  assert.equal(BRAIN.parseDueDate('kal 10 baje SMC meeting', now), '2026-12-14');
  assert.equal(BRAIN.parseDueDate('परसों LOC अपलोड करना है', now), '2026-12-15');
});

test('secrets said by mistake are never remembered', () => {
  for (const t of ['mera ATM PIN 4821 hai', 'OTP 552910 hai', 'password: School@123']) assert.ok(BRAIN.looksSecret(t), t);
  assert.ok(!BRAIN.looksSecret('principal ko circular PDF me chahiye'));
});

test('the public code names no school: UDISE and place come from the School profile', () => {
  assert.equal(BRAIN.OWNER.udise, '');
  assert.equal(BRAIN.OWNER.place, '');
  assert.doesNotMatch(BRAIN.buildContext ? String(BRAIN.SKILLS.map((s) => s.prompt).join(' ')) : '', /\d{11}/);
  BRAIN.setSchool({ udise: '12345678901', place: 'Rampur' });
  assert.equal(BRAIN.OWNER.udise, '12345678901');
  BRAIN.setSchool({ udise: 'not-a-code', place: '' });
  assert.equal(BRAIN.OWNER.udise, '', 'only an 11-digit UDISE is used');
  BRAIN.setSchool({});
});
