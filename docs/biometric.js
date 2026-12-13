/**
 * Touch / face unlock — the phone's own fingerprint or face check opens Jenni,
 * without weakening the PIN encryption underneath.
 *
 * How it works (the same idea password managers use for passkey unlock):
 *   1. Enrol while unlocked. The phone creates a passkey for Jenni with the
 *      WebAuthn PRF extension. PRF hands back a 32-byte secret that the
 *      authenticator only releases after the owner's fingerprint / face /
 *      screen lock — and it is the same secret every time for that passkey.
 *   2. That secret (through HKDF) becomes an AES-GCM key, and the PIN is
 *      encrypted under it. Only the encrypted PIN is stored.
 *   3. Unlock: fingerprint → secret → PIN → the normal PIN unlock. Every
 *      protection of the PIN path (vault, data key, wrong-PIN cooldown) still
 *      applies, because the PIN path is what actually runs.
 *
 * Where PRF is missing (older browsers, some app WebViews) enrolment refuses
 * honestly instead of storing the PIN somewhere weaker. Changing or removing
 * the PIN removes the enrolment.
 *
 * Why there is no "voice unlock": a browser has no speaker verification, and a
 * spoken passphrase is a password said out loud — anyone in the staff room
 * hears it and a phone can replay it. Voice can LOCK Jenni ("lock karo"); it
 * never unlocks her.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_BIO = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORE_KEY = 'jenni_bio_v1';
  const INFO = 'jenni-bio-unlock-v1';
  const AAD = 'jenni-bio-pin';

  const b64 = (bytes) => {
    const view = new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < view.length; i += 1) s += String.fromCharCode(view[i]);
    return btoa(s);
  };
  const unb64 = (text) => {
    const s = atob(String(text || ''));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
    return out;
  };
  const random = (n, c) => { const a = new Uint8Array(n); (c || crypto).getRandomValues(a); return a; };

  class BioError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  function env(deps) {
    const g = typeof globalThis !== 'undefined' ? globalThis : {};
    return {
      nav: (deps && deps.navigator) || g.navigator,
      PKC: (deps && deps.PublicKeyCredential) || g.PublicKeyCredential,
      crypto: (deps && deps.crypto) || g.crypto,
      secure: deps && deps.isSecureContext !== undefined ? deps.isSecureContext : g.isSecureContext !== false
    };
  }

  /** True only where a platform authenticator with user verification exists. */
  async function isSupported(deps) {
    const e = env(deps);
    if (!e.secure || !e.PKC || !e.nav || !e.nav.credentials || !e.crypto || !e.crypto.subtle) return false;
    try {
      return typeof e.PKC.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
        && await e.PKC.isUserVerifyingPlatformAuthenticatorAvailable() === true;
    } catch (error) { return false; }
  }

  async function keyFrom(secret, salt, c) {
    const base = await c.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
    return c.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(INFO) },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  const prfFirst = (credential) => {
    const ext = credential && typeof credential.getClientExtensionResults === 'function' ? credential.getClientExtensionResults() : {};
    const r = ext && ext.prf && ext.prf.results && ext.prf.results.first;
    return r ? new Uint8Array(r instanceof ArrayBuffer ? r : r.buffer ? r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength) : r) : null;
  };

  async function assertWith(e, credId, prfSalt) {
    let credential;
    try {
      credential = await e.nav.credentials.get({
        publicKey: {
          challenge: random(32, e.crypto),
          allowCredentials: [{ type: 'public-key', id: credId, transports: ['internal', 'hybrid'] }],
          userVerification: 'required',
          timeout: 60000,
          extensions: { prf: { eval: { first: prfSalt } } }
        }
      });
    } catch (error) {
      throw new BioError('CANCELLED', 'Fingerprint / face check poora nahi hua — PIN se kholo.');
    }
    const secret = prfFirst(credential);
    if (!secret) throw new BioError('NO_PRF', 'Is phone ka lock encryption key nahi de raha — PIN hi chalega.');
    return secret;
  }

  /**
   * Enrol the device. Needs the current PIN (the app is unlocked when this runs).
   * @returns {Promise<object>} the record to store under STORE_KEY
   */
  async function enrol(pin, deps) {
    const e = env(deps);
    if (!pin) throw new BioError('NO_PIN', 'Pehle PIN lagao — fingerprint usi PIN ko kholta hai.');
    if (!(await isSupported(deps))) throw new BioError('UNSUPPORTED', 'Is phone/browser me fingerprint unlock nahi hai.');
    const prfSalt = random(32, e.crypto);
    let created;
    try {
      created = await e.nav.credentials.create({
        publicKey: {
          challenge: random(32, e.crypto),
          rp: { name: 'Jenni' },
          user: { id: random(16, e.crypto), name: 'jenni-owner', displayName: 'Jenni owner' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
          timeout: 60000,
          extensions: { prf: { eval: { first: prfSalt } } }
        }
      });
    } catch (error) {
      throw new BioError('CANCELLED', 'Fingerprint setup cancel ho gaya.');
    }
    const ext = created && typeof created.getClientExtensionResults === 'function' ? created.getClientExtensionResults() : {};
    if (!ext || !ext.prf || ext.prf.enabled === false) {
      throw new BioError('NO_PRF', 'Is phone ka lock encryption key nahi de sakta — PIN hi chalega.');
    }
    const credId = new Uint8Array(created.rawId);
    // Some browsers return the secret at creation, most only on the first use.
    const secret = prfFirst(created) || await assertWith(e, credId, prfSalt);
    const hkdfSalt = random(16, e.crypto);
    const iv = random(12, e.crypto);
    const key = await keyFrom(secret, hkdfSalt, e.crypto);
    const data = await e.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(AAD) },
      key, new TextEncoder().encode(String(pin))
    );
    return { v: 1, credId: b64(credId), prfSalt: b64(prfSalt), hkdfSalt: b64(hkdfSalt), iv: b64(iv), data: b64(data), at: new Date().toISOString() };
  }

  /** Fingerprint / face → the PIN. Throws BioError on cancel or a stale record. */
  async function unlock(record, deps) {
    const e = env(deps);
    if (!record || record.v !== 1) throw new BioError('NOT_ENROLLED', 'Fingerprint unlock set nahi hai.');
    const secret = await assertWith(e, unb64(record.credId), unb64(record.prfSalt));
    const key = await keyFrom(secret, unb64(record.hkdfSalt), e.crypto);
    try {
      const plain = await e.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: unb64(record.iv), additionalData: new TextEncoder().encode(AAD) },
        key, unb64(record.data)
      );
      return new TextDecoder().decode(plain);
    } catch (error) {
      throw new BioError('STALE', 'Fingerprint record purana ho gaya — PIN se kholo aur Setup me dobara chalu karo.');
    }
  }

  function read(store) {
    try {
      const raw = store.getItem(STORE_KEY);
      const rec = raw ? JSON.parse(raw) : null;
      return rec && rec.v === 1 && rec.credId && rec.data ? rec : null;
    } catch (error) { return null; }
  }
  function write(store, record) { store.setItem(STORE_KEY, JSON.stringify(record)); }
  function remove(store) { try { store.removeItem(STORE_KEY); } catch (error) { /* ignore */ } }

  return { STORE_KEY, isSupported, enrol, unlock, read, write, remove, BioError };
});
