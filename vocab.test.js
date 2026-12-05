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

test('prompt carries the owner\'s UDISE and is short enough for Whisper', () => {
  assert.match(V.PROMPT, /20140300204/);
  assert.ok(V.PROMPT.length < 400);
});
