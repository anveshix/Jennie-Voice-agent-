package in.jenni.agent;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Phone control's fixed safety rules (सुरक्षा नियम). Pure Java, no Android
 * imports, so mobile/android/test can check every rule on a laptop or in CI.
 *
 *  • Apps where Jenni never acts: banks, UPI and wallets, password managers,
 *    Settings, the app installer, the permission screens, Play Store and Jenni
 *    itself (so a voice can never switch its own guards off).
 *  • Fields Jenni never touches: password, PIN, OTP, CVV, UPI PIN.
 *  • Buttons that need a "हाँ" tap first: send, pay, delete, call, allow …
 */
public final class PhonePolicy {
    private PhonePolicy() { }

    static final String SELF = "in.jenni.agent";

    private static final Set<String> BLOCKED = new HashSet<>(Arrays.asList(
            SELF,
            "com.android.settings", "com.google.android.settings.intelligence",
            "com.android.packageinstaller", "com.google.android.packageinstaller",
            "com.android.permissioncontroller", "com.google.android.permissioncontroller",
            "com.android.vending", "com.android.systemui.accessibility",
            "com.google.android.gms",                       // Google account, security, Play Protect
            "com.android.managedprovisioning", "com.android.keychain",
            // payments and banks common in India
            "com.google.android.apps.nbu.paisa.user", "net.one97.paytm", "com.phonepe.app",
            "in.org.npci.upiapp", "com.sbi.lotusintouch", "com.sbi.sbifreedomplus", "com.sbi.upi",
            "com.csam.icici.bank.imobile", "com.snapwork.hdfc", "com.hdfcbank.payzapp",
            "com.axis.mobile", "com.msf.kbank.mobile", "com.bankofbaroda.mconnect",
            "com.infrasofttech.indianbank", "com.pnb.pnbone", "com.canarabank.mobility",
            "com.unionbank.ecommerce.mobile.android", "com.mobikwik_new", "com.freecharge.android",
            "com.dreamplug.androidapp", "com.amazon.mshop.android.shopping.pay", "com.whatsapp.w4b.pay",
            "com.zerodha.kite3", "com.nextbillion.groww", "com.upstox.pro", "com.angelbroking.angelapp",
            "com.google.android.apps.walletnfcrel", "com.samsung.android.spay",
            // password managers and authenticators
            "com.google.android.apps.authenticator2", "com.azure.authenticator", "com.x8bit.bitwarden",
            "com.onepassword.android", "com.lastpass.lpandroid", "keepass2android.keepass2android"));

    private static final String[] BLOCKED_PARTS = {
            "bank", "upi", "wallet", "paisa", "loan", "finance", "trading", "broker", "crypto",
            "authenticator", "password", "vault", "keepass", "bitwarden", "lastpass", "packageinstaller",
            "permissioncontroller", "settings"};

    /** True if Jenni must not act inside (or open) this app. Unknown means blocked. */
    public static boolean blockedPackage(String pkg) {
        if (pkg == null || pkg.trim().isEmpty()) return true;
        String p = pkg.toLowerCase(Locale.ROOT).trim();
        if (BLOCKED.contains(p)) return true;
        for (String part : p.split("[._]")) {
            if (part.isEmpty()) continue;
            if (part.startsWith("pay") || part.endsWith("pay")) return true;
            for (String b : BLOCKED_PARTS) if (part.contains(b)) return true;
        }
        return false;
    }

    /** Commands allowed even while a blocked app is in front: they only leave it. */
    public static boolean escapesOnly(PhoneCommand.Kind k) {
        return k == PhoneCommand.Kind.BACK || k == PhoneCommand.Kind.HOME || k == PhoneCommand.Kind.STOP;
    }

    private static final Pattern SENSITIVE = Pattern.compile(
            "(pass\\s*word|passcode|pass\\s*code|\\bpin\\b|m-?pin|upi\\s*pin|\\botp\\b|one.?time|cvv|cvc|security\\s*code|"
            + "card\\s*number|verification\\s*code|पासवर्ड|पिन|ओटीपी|गुप्त)", Pattern.CASE_INSENSITIVE);

    /** A field Jenni must never read aloud, type into or tap. */
    public static boolean sensitiveField(boolean isPassword, String hint, String viewId, String text) {
        if (isPassword) return true;
        return hit(SENSITIVE, words(hint)) || hit(SENSITIVE, words(viewId)) || hit(SENSITIVE, words(text));
    }

    private static final Pattern RISKY = Pattern.compile(
            "(send|भेज|post|पोस्ट|share|शेयर|pay|भुगतान|पेमेंट|buy|ख़रीद|खरीद|order|ऑर्डर|delete|डिलीट|हटा|remove|"
            + "uninstall|call|कॉल|फ़ोन करो|submit|सबमिट|confirm|पुष्टि|accept|स्वीकार|allow|अनुमति|install|इंस्टॉल|"
            + "forward|फ़ॉरवर्ड|transfer|ट्रांसफ़र|recharge|रिचार्ज|book|बुक|subscribe|सब्सक्राइब|sign\\s*out|log\\s*out|logout|"
            + "reset|clear|block|ब्लॉक|report|unfollow|leave|exit|agree|सहमत|\\bok\\b|\\bokay\\b|\\byes\\b|हाँ|हां|ठीक|done|"
            + "publish|upload|अपलोड|reply|जवाब|archive|mute|turn\\s*off|disable|बंद)", Pattern.CASE_INSENSITIVE);

    /** A tap that needs a "हाँ" from the owner before it happens. */
    public static boolean riskyLabel(String label) {
        return hit(RISKY, label);
    }

    private static final Pattern DIGITS = Pattern.compile("\\d(?:[\\s-]?\\d){5,}");

    /** Screen text read aloud: runs of 6+ digits (OTPs, accounts, phones) become "•••". */
    public static String maskDigits(String s) {
        if (s == null) return "";
        return DIGITS.matcher(s).replaceAll("•••");
    }

    /** "com.x:id/upi_pin" → "com x id upi pin", so word rules see ids too. */
    private static String words(String s) {
        return s == null ? null : s.replaceAll("[_:/.\\-]+", " ").replaceAll("([a-z])([A-Z])", "$1 $2");
    }

    private static boolean hit(Pattern p, String s) {
        return s != null && !s.isEmpty() && p.matcher(s).find();
    }
}
