/* Short-term (session) memory and fingerprint / face unlock. */
const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('crypto');
const S = require('./docs/session.js');
const BIO = require('./docs/biometric.js');

test('session memory: keeps, dedupes, expires, refuses secrets, clears', () => {
  let clock = 1000;
  const s = S.createSession({ ttlMs: 60_000, max: 3, now: () => clock, reject: (t) => /pin|otp/i.test(t) });
  assert.ok(s.add('exam in room 12'));
  assert.ok(s.add('exam in room 12'));
  assert.equal(s.size, 1, 'the same thing twice is kept once');
  assert.equal(s.add('my PIN is 4821'), null, 'secrets are refused');
  s.add('bus at 2 pm'); s.add('invigilation 3rd period'); s.add('staff photo at 11');
  assert.equal(s.size, 3, 'oldest drops past the cap');
  assert.match(s.block(), /SHORT-TERM/);
  assert.match(s.block(), /staff photo/);
  assert.equal(s.forget('bus'), 1);
  assert.equal(s.last().text, 'staff photo at 11');
  const taken = s.take(s.last().id);
  assert.equal(taken.text, 'staff photo at 11');
  clock += 61_000;
  assert.equal(s.size, 0, 'items expire after the session time');
  assert.equal(s.block(), '');
  s.add('one more');
  assert.equal(s.clear(), 1);
  assert.equal(s.size, 0);
});

/* A fake phone authenticator: PRF secret = HMAC(device key, salt), as the spec describes. */
function fakePhone(opts = {}) {
  const deviceKey = nodeCrypto.randomBytes(32);
  const prf = (salt) => new Uint8Array(nodeCrypto.createHmac('sha256', deviceKey).update(Buffer.from(salt)).digest()).buffer;
  const calls = { create: 0, get: 0 };
  return {
    calls,
    deps: {
      crypto: nodeCrypto.webcrypto,
      isSecureContext: opts.insecure ? false : true,
      PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => !opts.noSensor },
      navigator: { credentials: {
        async create(o) {
          calls.create += 1;
          const ext = opts.noPrf ? {} : { prf: { enabled: true, results: opts.atCreate ? { first: prf(o.publicKey.extensions.prf.eval.first) } : undefined } };
          return { rawId: new Uint8Array([1, 2, 3]).buffer, getClientExtensionResults: () => ext };
        },
        async get(o) {
          calls.get += 1;
          if (opts.cancel) throw new Error('NotAllowedError');
          return { getClientExtensionResults: () => ({ prf: { results: { first: prf(o.publicKey.extensions.prf.eval.first) } } }) };
        }
      } }
    }
  };
}

test('fingerprint: enrol then unlock returns the PIN, which is never stored in clear', async () => {
  for (const atCreate of [false, true]) {
    const phone = fakePhone({ atCreate });
    const rec = await BIO.enrol('4821', phone.deps);
    assert.equal(rec.v, 1);
    assert.ok(!JSON.stringify(rec).includes('4821'));
    assert.equal(await BIO.unlock(rec, phone.deps), '4821');
    assert.equal(phone.calls.get, atCreate ? 1 : 2, 'one extra check only when the phone gives no secret at creation');
  }
});

test('fingerprint: another phone, a cancelled check, or a changed record never unlocks', async () => {
  const phone = fakePhone();
  const rec = await BIO.enrol('4821', phone.deps);
  await assert.rejects(BIO.unlock(rec, fakePhone().deps), (e) => e.code === 'STALE');
  await assert.rejects(BIO.unlock(rec, fakePhone({ cancel: true }).deps), (e) => e.code === 'CANCELLED');
  const tampered = Object.assign({}, rec, { data: Buffer.from('x'.repeat(24)).toString('base64') });
  await assert.rejects(BIO.unlock(tampered, phone.deps), (e) => e.code === 'STALE');
  await assert.rejects(BIO.unlock(null, phone.deps), (e) => e.code === 'NOT_ENROLLED');
});

test('fingerprint: refuses honestly where it cannot be done safely', async () => {
  await assert.rejects(BIO.enrol('4821', fakePhone({ noPrf: true }).deps), (e) => e.code === 'NO_PRF');
  await assert.rejects(BIO.enrol('4821', fakePhone({ noSensor: true }).deps), (e) => e.code === 'UNSUPPORTED');
  await assert.rejects(BIO.enrol('4821', fakePhone({ insecure: true }).deps), (e) => e.code === 'UNSUPPORTED');
  await assert.rejects(BIO.enrol('', fakePhone().deps), (e) => e.code === 'NO_PIN');
  assert.equal(await BIO.isSupported(fakePhone({ noSensor: true }).deps), false);
  assert.equal(await BIO.isSupported(fakePhone().deps), true);
});

test('fingerprint record: read/write/remove ignore junk', () => {
  const store = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.equal(BIO.read(ls), null);
  ls.setItem(BIO.STORE_KEY, '{bad json');
  assert.equal(BIO.read(ls), null);
  BIO.write(ls, { v: 1, credId: 'a', data: 'b' });
  assert.equal(BIO.read(ls).credId, 'a');
  BIO.remove(ls);
  assert.equal(BIO.read(ls), null);
});
