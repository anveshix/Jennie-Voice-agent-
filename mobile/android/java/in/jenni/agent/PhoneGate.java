package in.jenni.agent;

import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;

/**
 * The "never on its own" lock (कभी ख़ुद से नहीं). Pure Java, tested in
 * mobile/android/test.
 *
 * Phone control acts only with a one-time proof that is made from all of:
 *   1. a real finger tap on the bubble's हाथ button, used once and only for
 *      {@link #TAP_TTL_MS} after the tap;
 *   2. the owner's voice, checked on the phone ({@link VoicePrint});
 *   3. the exact words heard for that tap;
 *   4. an unlocked phone.
 * A proof works once, for those words only, and only for {@link #PROOF_TTL_MS}.
 * A risky step (send, pay, delete…) needs a second real tap on "हाँ" within
 * {@link #CONFIRM_TTL_MS}. Nothing here can be scheduled, repeated or replayed,
 * and the web page and the AI model have no way to make a tap or a proof.
 */
public final class PhoneGate {
    public static final long TAP_TTL_MS = 30_000;     // tap → finished speaking (≤8 s), voice checked, words back
    public static final long PROOF_TTL_MS = 5_000;    // proof → the one action
    public static final long CONFIRM_TTL_MS = 15_000; // risky step → "हाँ" tap

    /** A finger tap. Made only from a touch event on Jenni's own button. */
    public static final class Tap {
        final long id;
        final long at;
        private Tap(long id, long at) { this.id = id; this.at = at; }
    }

    /** A one-time permission for exactly one command. */
    public static final class Proof {
        final long id;
        final long at;
        final String heard;
        final boolean confirmOnly;
        private Proof(long id, long at, String heard, boolean confirmOnly) {
            this.id = id; this.at = at; this.heard = heard; this.confirmOnly = confirmOnly;
        }
    }

    public enum Refusal { NONE, NO_TAP, TAP_USED, TAP_OLD, VOICE, LOCKED, NO_WORDS, NO_PROOF, PROOF_USED, PROOF_OLD,
        WORDS_CHANGED, NOT_ENABLED, NOT_ENROLLED, NEEDS_CONFIRM }

    private final SecureRandom rnd = new SecureRandom();
    private final Map<Long, Long> taps = new HashMap<>();        // id → time, removed when used
    private final Map<Long, Proof> proofs = new HashMap<>();     // id → proof, removed when used
    private final Map<Long, Proof> pending = new HashMap<>();    // risky, waiting for "हाँ"
    private Refusal last = Refusal.NONE;

    public Refusal lastRefusal() { return last; }

    private long newId() {
        long id;
        do { id = rnd.nextLong(); } while (id == 0 || taps.containsKey(id) || proofs.containsKey(id) || pending.containsKey(id));
        return id;
    }

    /** Called only from the touch listener of the हाथ / हाँ buttons. */
    public synchronized Tap tap(long now) {
        Tap t = new Tap(newId(), now);
        taps.put(t.id, now);
        return t;
    }

    private boolean useTap(Tap t, long now) {
        if (t == null) { last = Refusal.NO_TAP; return false; }
        Long at = taps.remove(t.id);
        if (at == null || at != t.at) { last = Refusal.TAP_USED; return false; }
        if (now < at || now - at > TAP_TTL_MS) { last = Refusal.TAP_OLD; return false; }
        return true;
    }

    /**
     * After the owner spoke: make the one proof for these words.
     * Returns null (and nothing can act) if any check fails.
     */
    public synchronized Proof issue(Tap tap, boolean voicePassed, String heard, boolean unlocked, long now) {
        if (!useTap(tap, now)) return null;
        if (!voicePassed) { last = Refusal.VOICE; return null; }
        if (!unlocked) { last = Refusal.LOCKED; return null; }
        if (heard == null || heard.trim().isEmpty()) { last = Refusal.NO_WORDS; return null; }
        Proof p = new Proof(newId(), now, heard.trim(), false);
        proofs.put(p.id, p);
        last = Refusal.NONE;
        return p;
    }

    /**
     * The phone service asks this right before it acts. True once per proof.
     * A risky step is parked instead and needs {@link #confirm}.
     */
    public synchronized boolean consume(Proof p, String heard, boolean risky, boolean unlocked,
                                        boolean enabled, boolean enrolled, long now) {
        if (p == null) { last = Refusal.NO_PROOF; return false; }
        Proof known = proofs.remove(p.id);
        if (known != p) { last = Refusal.PROOF_USED; return false; }
        if (now < p.at || now - p.at > PROOF_TTL_MS) { last = Refusal.PROOF_OLD; return false; }
        if (heard == null || !p.heard.equals(heard.trim())) { last = Refusal.WORDS_CHANGED; return false; }
        if (!enabled) { last = Refusal.NOT_ENABLED; return false; }
        if (!enrolled) { last = Refusal.NOT_ENROLLED; return false; }
        if (!unlocked) { last = Refusal.LOCKED; return false; }
        if (risky && !p.confirmOnly) {
            pending.put(p.id, p);
            last = Refusal.NEEDS_CONFIRM;
            return false;
        }
        last = Refusal.NONE;
        return true;
    }

    /** The owner tapped "हाँ" for a parked risky step: one fresh proof for it. */
    public synchronized Proof confirm(Proof parked, Tap yes, boolean unlocked, long now) {
        if (parked == null || pending.remove(parked.id) != parked) { last = Refusal.NO_PROOF; return null; }
        if (now - parked.at > CONFIRM_TTL_MS) { last = Refusal.PROOF_OLD; return null; }
        if (yes == null || yes.at < parked.at) { last = Refusal.NO_TAP; return null; }
        if (!useTap(yes, now)) return null;
        if (!unlocked) { last = Refusal.LOCKED; return null; }
        Proof p = new Proof(newId(), now, parked.heard, true);
        proofs.put(p.id, p);
        last = Refusal.NONE;
        return p;
    }

    /** "ruko", the ✕, the lock screen or turning phone control off: forget everything. */
    public synchronized void clear() {
        taps.clear();
        proofs.clear();
        pending.clear();
    }

    synchronized int openCount() {
        return taps.size() + proofs.size() + pending.size();
    }
}
