'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('./docs/live.js');
const T = require('./docs/tools.js');

const specs = T.DEFS.map((d) => ({ type: 'function', function: { name: d.name, description: d.description, parameters: d.parameters } }));

test('every Jenni tool becomes a Gemini-legal declaration (UPPERCASE types, no additionalProperties, no bare objects)', () => {
  const setup = L.setupMessage({ tools: specs, instructions: 'x' }).setup;
  const decls = setup.tools[0].functionDeclarations;
  assert.equal(decls.length, specs.length);
  const json = JSON.stringify(decls);
  assert.doesNotMatch(json, /additionalProperties/);
  assert.doesNotMatch(json, /"type":"(string|object|integer|array)"/);
  const doc = decls.find((d) => d.name === 'make_document');
  assert.equal(doc.parameters.properties.fields.type, 'STRING');
  assert.ok(!decls.find((d) => d.name === 'list_tasks' && d.parameters && !d.parameters.properties));
});

test('no tools → no tools key; free-form object args are restored from JSON text', () => {
  assert.equal(L.setupMessage({ instructions: 'x' }).setup.tools, undefined);
  const spec = specs.find((s) => s.function.name === 'make_document');
  const args = L.parseArgs({ type: 'circular', fields: '{"subject":"फीस","body":"x"}' }, spec);
  assert.deepEqual(args.fields, { subject: 'फीस', body: 'x' });
  assert.deepEqual(L.parseArgs({ type: 'notice', fields: 'not json' }, spec).fields, {});
});

test('toolCall packets and responses round-trip', () => {
  const p = L.readPacket({ toolCall: { functionCalls: [{ id: 'a', name: 'drive_search', args: { query: 'SA1' } }] } });
  assert.deepEqual(p, { kind: 'toolCall', calls: [{ id: 'a', name: 'drive_search', args: { query: 'SA1' } }] });
  assert.deepEqual(L.readPacket({ toolCallCancellation: { ids: ['a'] } }), { kind: 'toolCancel', ids: ['a'] });
  assert.deepEqual(L.toolResponseMessage([{ id: 'a', name: 'drive_search', output: 'x' }]), { toolResponse: { functionResponses: [{ id: 'a', name: 'drive_search', response: { output: 'x' } }] } });
});

test('server mode uses the ephemeral-token endpoint, never a key= URL', () => {
  const u = L.tokenUrl('auth_tokens/abc');
  assert.match(u, /v1alpha.*BidiGenerateContentConstrained\?access_token=auth_tokens%2Fabc$/);
  assert.doesNotMatch(u, /key=/);
});
