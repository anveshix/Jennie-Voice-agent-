'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('./docs/vocab.js');

test('acronyms are repaired in Hindi and English spellings', () => {
  assert.equal(V.fix('यू डाइस कोड बताओ'), 'UDISE कोड बताओ');
  assert.equal(V.fix('सीबीएसई का परिपत्र'), 'CBSE का परिपत्र');
  assert.equal(V.fix('s a one result'), 'SA1 result');
  assert.equal(V.fix('एस ए वन का रिज़ल्ट'), 'SA1 का रिज़ल्ट');
  assert.equal(V.fix('c b s e circular'), 'CBSE circular');
  assert.equal(V.fix('एनसीईआरटी notes'), 'NCERT notes');
});

test('ordinary words are left alone', () => {
  for (const t of ['I use a base', 'sa mat bolo', 'मैं स्कूल जा रहा हूँ', 'sad one', 'pgta']) assert.equal(V.fix(t), t);
});

test('prompt carries the owner\'s UDISE from the profile, names no school by itself, and is short enough for Whisper', () => {
  assert.doesNotMatch(V.PROMPT, /\d{11}/);
  const p = V.promptFor({ udise: '12345678901', place: 'Rampur, Sample State' });
  assert.match(p, /UDISE 12345678901/);
  assert.match(p, /Rampur/);
  assert.ok(p.length < 400);
});
