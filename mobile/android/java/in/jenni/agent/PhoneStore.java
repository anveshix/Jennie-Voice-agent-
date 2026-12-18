package in.jenni.agent;

import android.app.KeyguardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What phone control remembers, all in app-private storage (backup is off):
 * the owner's yes after the disclosure, the owner's voice template, and the
 * last 24 hours of "Kya kiya" (what Jenni did on the phone). No audio is kept.
 */
final class PhoneStore {
    private PhoneStore() { }

    private static final String FILE = "jenni_phone";
    private static final String KEY_CONSENT = "consent_at";
    private static final String KEY_VOICE = "voice_template";
    private static final String KEY_LOG = "log";
    private static final String KEY_NO_PIPE = "recognizer_needs_own_mic";
    private static final long DAY_MS = 24L * 60 * 60 * 1000;
    private static final int LOG_MAX = 100;

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    /** Android 13+: the only versions where the voice check and the words can come from one recording. */
    static boolean voiceLockSupported() {
        return Build.VERSION.SDK_INT >= 33;
    }

    static boolean deviceSecure(Context ctx) {
        KeyguardManager k = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        return k != null && k.isDeviceSecure();
    }

    static boolean consented(Context ctx) {
        return prefs(ctx).getLong(KEY_CONSENT, 0) > 0;
    }

    static VoicePrint.Template voice(Context ctx) {
        return VoicePrint.Template.parse(prefs(ctx).getString(KEY_VOICE, null));
    }

    static boolean enrolled(Context ctx) {
        return voice(ctx) != null;
    }

    /** Called only after the phone's own screen-lock check passed (see VoiceEnrollActivity). */
    static void saveOwner(Context ctx, VoicePrint.Template t) {
        prefs(ctx).edit().putString(KEY_VOICE, t.serialize()).putLong(KEY_CONSENT, System.currentTimeMillis())
                .putBoolean(KEY_NO_PIPE, false).apply();
        log(ctx, "आवाज़ सिखाई (Voice enrolled)", true);
    }

    /** Off: forget the yes and the voice. Turning back on needs the screen lock and enrolment again. */
    static void turnOff(Context ctx) {
        prefs(ctx).edit().remove(KEY_CONSENT).remove(KEY_VOICE).apply();
        log(ctx, "फ़ोन कंट्रोल बंद (Phone control off)", true);
    }

    static boolean recognizerNeedsOwnMic(Context ctx) {
        return prefs(ctx).getBoolean(KEY_NO_PIPE, false);
    }

    static void markRecognizerNeedsOwnMic(Context ctx) {
        prefs(ctx).edit().putBoolean(KEY_NO_PIPE, true).apply();
    }

    /** Accessibility switch for JenniPhoneService is on in Android settings. */
    static boolean serviceOn(Context ctx) {
        String on = Settings.Secure.getString(ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (TextUtils.isEmpty(on)) return false;
        ComponentName me = new ComponentName(ctx, JenniPhoneService.class);
        for (String s : on.split(":")) {
            ComponentName c = ComponentName.unflattenFromString(s);
            if (me.equals(c)) return true;
        }
        return false;
    }

    /** Everything needed before a single action may happen. */
    static boolean ready(Context ctx) {
        return voiceLockSupported() && consented(ctx) && enrolled(ctx) && deviceSecure(ctx)
                && !recognizerNeedsOwnMic(ctx) && serviceOn(ctx) && JenniPhoneService.connected();
    }

    static synchronized void log(Context ctx, String what, boolean done) {
        try {
            long now = System.currentTimeMillis();
            JSONArray old = new JSONArray(prefs(ctx).getString(KEY_LOG, "[]"));
            JSONArray keep = new JSONArray();
            for (int i = Math.max(0, old.length() - (LOG_MAX - 1)); i < old.length(); i++) {
                JSONObject o = old.optJSONObject(i);
                if (o != null && now - o.optLong("at") < DAY_MS) keep.put(o);
            }
            JSONObject e = new JSONObject();
            e.put("at", now);
            e.put("what", PhonePolicy.maskDigits(what == null ? "" : what).trim());
            e.put("done", done);
            keep.put(e);
            prefs(ctx).edit().putString(KEY_LOG, keep.toString()).apply();
        } catch (Exception ignored) {
            // the log is a convenience; never block an action on it
        }
    }

    static JSONArray readLog(Context ctx) {
        try {
            long now = System.currentTimeMillis();
            JSONArray old = new JSONArray(prefs(ctx).getString(KEY_LOG, "[]"));
            JSONArray out = new JSONArray();
            for (int i = 0; i < old.length(); i++) {
                JSONObject o = old.optJSONObject(i);
                if (o != null && now - o.optLong("at") < DAY_MS) out.put(o);
            }
            return out;
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    static void clearLog(Context ctx) {
        prefs(ctx).edit().remove(KEY_LOG).apply();
    }
}
