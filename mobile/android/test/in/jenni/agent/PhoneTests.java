package in.jenni.agent;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Plain-Java checks for phone control's safety core. No Android needed:
 *   sh mobile/android/test/run.sh
 * Exits non-zero on the first failure.
 */
public final class PhoneTests {
    private static int passed;

    public static void main(String[] args) {
        grammar();
        policy();
        gateNeverActsAlone();
        voiceOwnerOnly();
        System.out.println("phone tests passed: " + passed);
    }

    private static void ok(boolean cond, String what) {
        if (!cond) throw new AssertionError("FAILED: " + what);
        passed++;
    }

    private static void is(String heard, PhoneCommand.Kind kind, String arg) {
        PhoneCommand c = PhoneGrammar.parse(heard);
        ok(c.kind == kind, "'" + heard + "' → " + kind + " (got " + c + ")");
        if (arg != null) ok(c.arg.equals(arg), "'" + heard + "' arg '" + arg + "' (got '" + c.arg + "')");
    }

    /* ── commands ── */
    static void grammar() {
        is("WhatsApp kholo", PhoneCommand.Kind.OPEN, "WhatsApp");
        is("WhatsApp खोलो", PhoneCommand.Kind.OPEN, "WhatsApp");
        is("यूट्यूब चलाओ", PhoneCommand.Kind.OPEN, "यूट्यूब");
        is("open google maps", PhoneCommand.Kind.OPEN, "google maps");
        is("Jenni please camera app kholo", PhoneCommand.Kind.OPEN, "camera");
        is("पीछे जाओ", PhoneCommand.Kind.BACK, "");
        is("wapas jao", PhoneCommand.Kind.BACK, "");
        is("home", PhoneCommand.Kind.HOME, "");
        is("home screen pe jao", PhoneCommand.Kind.HOME, "");
        is("recent apps", PhoneCommand.Kind.RECENTS, "");
        is("notification kholo", PhoneCommand.Kind.NOTIFICATIONS, "");
        is("नोटिफिकेशन खोलो", PhoneCommand.Kind.NOTIFICATIONS, "");
        is("neeche scroll karo", PhoneCommand.Kind.SCROLL_DOWN, "");
        is("नीचे", PhoneCommand.Kind.SCROLL_DOWN, "");
        is("ऊपर स्क्रॉल करो", PhoneCommand.Kind.SCROLL_UP, "");
        is("screen padho", PhoneCommand.Kind.READ, "");
        is("स्क्रीन पढ़ो", PhoneCommand.Kind.READ, "");
        is("Search pe tap karo", PhoneCommand.Kind.TAP, "Search");
        is("सर्च पर टैप करो", PhoneCommand.Kind.TAP, "सर्च");
        is("tap Settings", PhoneCommand.Kind.TAP, "Settings");
        is("Send dabao", PhoneCommand.Kind.TAP, "Send");
        is("isme likho kal milte hain", PhoneCommand.Kind.TYPE, "kal milte hain");
        is("इसमें लिखो नमस्ते सर", PhoneCommand.Kind.TYPE, "नमस्ते सर");
        is("type karo good morning", PhoneCommand.Kind.TYPE, "good morning");
        is("ruko", PhoneCommand.Kind.STOP, "");
        is("बस", PhoneCommand.Kind.STOP, "");
        // never guesses
        is("mummy ko call karo", PhoneCommand.Kind.UNSUPPORTED, "call");
        is("aaj mausam kaisa hai", PhoneCommand.Kind.UNSUPPORTED, null);
        is("", PhoneCommand.Kind.UNSUPPORTED, null);
        is("kal milte hain likho", PhoneCommand.Kind.UNSUPPORTED, null);     // no "isme/yahan" marker: no typing
        // matching names
        ok(PhoneGrammar.match("WhatsApp", "WhatsApp") == 3, "exact name");
        ok(PhoneGrammar.match("व्हाट्सएप", "WhatsApp") >= 1, "Hindi spelling of WhatsApp");
        ok(PhoneGrammar.match("watsapp", "WhatsApp") == 2, "loose spelling");
        ok(PhoneGrammar.match("यूट्यूब", "YouTube") >= 1, "Hindi spelling of YouTube");
        ok(PhoneGrammar.match("camera", "Calendar") == 0, "different apps do not match");
        ok(PhoneGrammar.match("send", "sent") == 0, "short words need an exact outline");
    }

    /* ── fixed rules ── */
    static void policy() {
        String[] blocked = {"com.phonepe.app", "net.one97.paytm", "com.google.android.apps.nbu.paisa.user", "com.sbi.lotusintouch",
                "com.android.settings", "com.google.android.packageinstaller", "com.google.android.permissioncontroller",
                "com.android.vending", "in.jenni.agent", "com.example.mybank", "com.foo.upi", "com.x8bit.bitwarden", "", null};
        for (String p : blocked) ok(PhonePolicy.blockedPackage(p), "blocked: " + p);
        String[] allowed = {"com.whatsapp", "com.google.android.youtube", "com.android.chrome", "com.google.android.apps.maps",
                "com.android.camera", "com.google.android.dialer"};
        for (String p : allowed) ok(!PhonePolicy.blockedPackage(p), "allowed: " + p);
        ok(PhonePolicy.escapesOnly(PhoneCommand.Kind.BACK) && PhonePolicy.escapesOnly(PhoneCommand.Kind.HOME), "back/home leave a blocked app");
        ok(!PhonePolicy.escapesOnly(PhoneCommand.Kind.TAP) && !PhonePolicy.escapesOnly(PhoneCommand.Kind.TYPE), "no tap/type in a blocked app");
        ok(PhonePolicy.sensitiveField(true, "", "", ""), "password field");
        ok(PhonePolicy.sensitiveField(false, "Enter OTP", "", ""), "OTP hint");
        ok(PhonePolicy.sensitiveField(false, "", "com.x:id/upi_pin", ""), "UPI PIN id");
        ok(PhonePolicy.sensitiveField(false, "पासवर्ड डालें", "", ""), "Hindi password hint");
        ok(!PhonePolicy.sensitiveField(false, "Message", "com.whatsapp:id/entry", ""), "message box is fine");
        for (String r : new String[]{"Send", "भेजें", "Pay ₹200", "Delete", "हटाएं", "Call", "Allow", "Install", "OK", "Submit", "Buy now"}) {
            ok(PhonePolicy.riskyLabel(r), "risky: " + r);
        }
        for (String s : new String[]{"Search", "Chats", "Back", "Videos", "सर्च"}) ok(!PhonePolicy.riskyLabel(s), "plain: " + s);
        ok(PhonePolicy.maskDigits("OTP is 482913").equals("OTP is •••"), "mask OTP");
        ok(PhonePolicy.maskDigits("A/c 1234 5678 9012").equals("A/c •••"), "mask account");
        ok(PhonePolicy.maskDigits("Room 42").equals("Room 42"), "short numbers stay");
    }

    /* ── never on its own ── */
    static void gateNeverActsAlone() {
        PhoneGate g = new PhoneGate();
        long t0 = 1_000_000;
        String w = "WhatsApp kholo";

        ok(g.issue(null, true, w, true, t0) == null && g.lastRefusal() == PhoneGate.Refusal.NO_TAP, "no tap, no proof");
        ok(!g.consume(null, w, false, true, true, true, t0), "no proof, no action");

        PhoneGate.Tap tap = g.tap(t0);
        ok(g.issue(tap, false, w, true, t0 + 3000) == null && g.lastRefusal() == PhoneGate.Refusal.VOICE, "other voice refused");
        ok(g.issue(tap, true, w, true, t0 + 3100) == null && g.lastRefusal() == PhoneGate.Refusal.TAP_USED, "a tap works once");

        PhoneGate.Tap old = g.tap(t0);
        ok(g.issue(old, true, w, true, t0 + PhoneGate.TAP_TTL_MS + 1) == null && g.lastRefusal() == PhoneGate.Refusal.TAP_OLD, "old tap refused");
        ok(g.issue(g.tap(t0), true, w, false, t0 + 10) == null && g.lastRefusal() == PhoneGate.Refusal.LOCKED, "locked phone refused");
        ok(g.issue(g.tap(t0), true, " ", true, t0 + 10) == null, "no words, no proof");

        PhoneGate.Proof p = g.issue(g.tap(t0), true, w, true, t0 + 2000);
        ok(p != null, "owner tap + owner voice + words = proof");
        ok(!g.consume(p, "YouTube kholo", false, true, true, true, t0 + 2100)
                && g.lastRefusal() == PhoneGate.Refusal.WORDS_CHANGED, "proof is for those words only");
        ok(!g.consume(p, w, false, true, true, true, t0 + 2200), "a failed proof is burnt");

        PhoneGate.Proof p2 = g.issue(g.tap(t0), true, w, true, t0 + 2000);
        ok(!g.consume(p2, w, false, true, true, true, t0 + 2000 + PhoneGate.PROOF_TTL_MS + 1), "stale proof refused");
        PhoneGate.Proof p3 = g.issue(g.tap(t0), true, w, true, t0 + 2000);
        ok(!g.consume(p3, w, false, true, false, true, t0 + 2100) && g.lastRefusal() == PhoneGate.Refusal.NOT_ENABLED, "off means off");
        PhoneGate.Proof p4 = g.issue(g.tap(t0), true, w, true, t0 + 2000);
        ok(!g.consume(p4, w, false, true, true, false, t0 + 2100) && g.lastRefusal() == PhoneGate.Refusal.NOT_ENROLLED, "no voice enrolled, no action");

        PhoneGate.Proof good = g.issue(g.tap(t0), true, w, true, t0 + 2000);
        ok(g.consume(good, w, false, true, true, true, t0 + 2500), "one action");
        ok(!g.consume(good, w, false, true, true, true, t0 + 2600) && g.lastRefusal() == PhoneGate.Refusal.PROOF_USED, "replay refused");

        // risky: parked until a second real tap on हाँ
        String send = "Send dabao";
        PhoneGate.Proof r = g.issue(g.tap(t0), true, send, true, t0 + 2000);
        ok(!g.consume(r, send, true, true, true, true, t0 + 2100) && g.lastRefusal() == PhoneGate.Refusal.NEEDS_CONFIRM, "risky waits for हाँ");
        ok(g.confirm(r, null, true, t0 + 3000) == null, "no हाँ tap, no action");
        PhoneGate.Proof r2 = g.issue(g.tap(t0 + 5000), true, send, true, t0 + 6000);
        g.consume(r2, send, true, true, true, true, t0 + 6100);
        ok(g.confirm(r2, g.tap(t0 + 5500), true, t0 + 7000) == null, "हाँ tap from before the question does not count");
        PhoneGate.Proof r3 = g.issue(g.tap(t0 + 8000), true, send, true, t0 + 9000);
        g.consume(r3, send, true, true, true, true, t0 + 9100);
        PhoneGate.Proof yes = g.confirm(r3, g.tap(t0 + 9500), true, t0 + 9600);
        ok(yes != null && g.consume(yes, send, true, true, true, true, t0 + 9700), "हाँ tap → exactly one risky action");
        ok(!g.consume(yes, send, true, true, true, true, t0 + 9800), "and only once");
        PhoneGate.Proof r4 = g.issue(g.tap(t0 + 20000), true, send, true, t0 + 21000);
        g.consume(r4, send, true, true, true, true, t0 + 21100);
        ok(g.confirm(r4, g.tap(t0 + 40000), true, t0 + 40000) == null, "late हाँ refused");

        g.tap(t0);
        g.clear();
        ok(g.openCount() == 0, "ruko clears every open tap and proof");
    }

    /* ── only the owner's voice ── */

    /** A rough synthetic speaker: pitch, vocal-tract length and breathiness. */
    static final class Speaker {
        final double f0, tract, breath;
        Speaker(double f0, double tract, double breath) { this.f0 = f0; this.tract = tract; this.breath = breath; }

        short[] say(long seed, double seconds, double noise) {
            Random r = new Random(seed);
            int n = (int) (VoicePrint.RATE * seconds);
            double[] out = new double[n];
            double[][] vowels = {{730, 1090, 2440}, {270, 2290, 3010}, {300, 870, 2240}, {530, 1840, 2480}, {570, 840, 2410}, {660, 1720, 2410}};
            double phase = 0;
            double[] y1 = new double[3], y2 = new double[3];
            int seg = VoicePrint.RATE / 5;
            for (int i = 0; i < n; i++) {
                int vi = (int) ((i / seg + seed) % vowels.length);
                boolean pause = (i / seg) % 4 == 3 && (i % seg) < seg / 3;
                double f = f0 * (1 + 0.06 * Math.sin(2 * Math.PI * i / (VoicePrint.RATE * 0.9) + seed)) * (1 + 0.01 * r.nextGaussian());
                phase += f / VoicePrint.RATE;
                double src = 0;
                if (phase >= 1) { phase -= 1; src = 1; }
                src += breath * r.nextGaussian() * 0.3;
                if (pause) src = 0.001 * r.nextGaussian();
                double s = 0;
                for (int k = 0; k < 3; k++) {
                    double fc = vowels[vi][k] / tract, bw = 80 + 40 * k;
                    double rad = Math.exp(-Math.PI * bw / VoicePrint.RATE);
                    double a1 = 2 * rad * Math.cos(2 * Math.PI * fc / VoicePrint.RATE), a2 = -rad * rad;
                    double y = src + a1 * y1[k] + a2 * y2[k];
                    y2[k] = y1[k]; y1[k] = y;
                    s += y / (k + 1);
                }
                out[i] = s;
            }
            double peak = 1e-9;
            for (double v : out) peak = Math.max(peak, Math.abs(v));
            double gain = (0.25 + 0.15 * r.nextDouble()) / peak;
            short[] pcm = new short[n];
            for (int i = 0; i < n; i++) {
                double v = out[i] * gain + noise * r.nextGaussian();
                pcm[i] = (short) Math.max(-32768, Math.min(32767, v * 32767));
            }
            return pcm;
        }
    }

    static void voiceOwnerOnly() {
        Speaker owner = new Speaker(118, 1.00, 0.15);
        Speaker[] others = {
                new Speaker(215, 1.18, 0.20),   // a woman
                new Speaker(280, 1.35, 0.25),   // a child
                new Speaker(160, 1.10, 0.10),   // a younger man
                new Speaker(122, 0.88, 0.35),   // similar pitch, longer tract, breathier
        };
        List<double[]> enrol = new ArrayList<>();
        for (int i = 0; i < VoicePrint.ENROL_COUNT; i++) {
            double[] f = VoicePrint.features(owner.say(100 + i, 1.8 + 0.3 * i, 0.002 + 0.001 * i));
            ok(f != null, "enrol sentence " + i + " has voice");
            enrol.add(f);
        }
        VoicePrint.Template t = VoicePrint.enrol(enrol);
        ok(t != null, "template made");
        ok(VoicePrint.enrol(enrol.subList(0, 3)) == null, "needs 5 sentences");
        VoicePrint.Template back = VoicePrint.Template.parse(t.serialize());
        ok(back != null && Math.abs(back.limit - t.limit) < 1e-4, "template saves and loads");
        ok(VoicePrint.Template.parse("v1;junk") == null && VoicePrint.Template.parse(null) == null, "broken template refused");

        int ownerPass = 0, ownerTries = 12;
        for (int i = 0; i < ownerTries; i++) {
            VoicePrint.Check c = VoicePrint.verify(back, owner.say(500 + i, 1.6, 0.004));
            if (c.passed) ownerPass++;
        }
        ok(ownerPass >= ownerTries - 2, "owner passes (" + ownerPass + "/" + ownerTries + ")");
        System.out.println("  owner: " + ownerPass + "/" + ownerTries + " passed");

        for (int s = 0; s < others.length; s++) {
            int pass = 0;
            for (int i = 0; i < 10; i++) if (VoicePrint.verify(back, others[s].say(900 + 31 * s + i, 1.6, 0.004)).passed) pass++;
            // honest bar: clearly different voices never pass; a man of nearly the same pitch rarely does
            int allowed = s == 3 ? 2 : 0;
            ok(pass <= allowed, "other voice " + s + " refused (" + pass + "/10 passed)");
            System.out.println("  other voice " + s + ": " + pass + "/10 passed");
        }
        VoicePrint.Check silence = VoicePrint.verify(back, new short[VoicePrint.RATE]);
        ok(!silence.passed && silence.tooShort, "silence never passes");
        Random r = new Random(7);
        short[] hiss = new short[VoicePrint.RATE * 2];
        for (int i = 0; i < hiss.length; i++) hiss[i] = (short) (r.nextGaussian() * 3000);
        ok(!VoicePrint.verify(back, hiss).passed, "noise never passes");
        ok(!VoicePrint.verify(null, owner.say(1, 1.6, 0.004)).passed, "no template, no pass");
    }
}
