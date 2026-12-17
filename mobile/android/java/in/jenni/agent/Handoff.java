package in.jenni.agent;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.List;

/**
 * Work that the bubble, a widget, the quick tile or the notification hands to
 * the web app (where Jenni's AI and the PIN vault live).
 *
 * In-process parts (the bubble service) write straight into a small queue in
 * private SharedPreferences. Parts that need a PendingIntent (widgets, tile,
 * notification) open MainActivity with a per-install random token in the
 * extras; MainActivity only queues an intent whose token matches, so no other
 * app can make Jenni type or send anything.
 */
public final class Handoff {
    public static final String PREFS = "jenni_native";
    public static final String EXTRA_KIND = "in.jenni.agent.KIND";
    public static final String EXTRA_TEXT = "in.jenni.agent.TEXT";
    public static final String EXTRA_TOKEN = "in.jenni.agent.TOKEN";

    static final List<String> KINDS = Arrays.asList("voice", "text", "edit", "type", "bubble", "home");
    private static final String KEY_QUEUE = "queue";
    private static final String KEY_TOKEN = "token";
    private static final int MAX_ITEMS = 10;
    private static final int MAX_TEXT = 4000;

    private Handoff() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static synchronized String token(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String t = p.getString(KEY_TOKEN, null);
        if (t == null || t.length() < 20) {
            byte[] raw = new byte[24];
            new SecureRandom().nextBytes(raw);
            t = Base64.encodeToString(raw, Base64.NO_WRAP | Base64.URL_SAFE | Base64.NO_PADDING);
            p.edit().putString(KEY_TOKEN, t).apply();
        }
        return t;
    }

    static String clean(String text) {
        if (text == null) return "";
        String t = text.replaceAll("\\s+", " ").trim();
        return t.length() > MAX_TEXT ? t.substring(0, MAX_TEXT) : t;
    }

    /** Queue one item. Returns false for an unknown kind or an empty text item. */
    static synchronized boolean push(Context ctx, String kind, String text) {
        if (kind == null || !KINDS.contains(kind)) return false;
        String t = clean(text);
        if ("text".equals(kind) && t.isEmpty()) return false;
        try {
            SharedPreferences p = prefs(ctx);
            JSONArray q = new JSONArray(p.getString(KEY_QUEUE, "[]"));
            JSONArray next = new JSONArray();
            int start = Math.max(0, q.length() - (MAX_ITEMS - 1));
            for (int i = start; i < q.length(); i++) next.put(q.get(i));
            JSONObject item = new JSONObject();
            item.put("kind", kind);
            item.put("text", t);
            item.put("at", System.currentTimeMillis());
            next.put(item);
            p.edit().putString(KEY_QUEUE, next.toString()).apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Everything queued, oldest first; the queue is emptied. */
    static synchronized JSONArray drain(Context ctx) {
        SharedPreferences p = prefs(ctx);
        JSONArray out;
        try {
            out = new JSONArray(p.getString(KEY_QUEUE, "[]"));
        } catch (Exception e) {
            out = new JSONArray();
        }
        p.edit().putString(KEY_QUEUE, "[]").apply();
        return out;
    }

    /** MainActivity calls this for every intent; only our own token is accepted. */
    static boolean acceptIntent(Context ctx, Intent intent) {
        if (intent == null) return false;
        String kind, text, given;
        try {
            // Another app can start MainActivity with junk extras (a broken
            // Parcelable makes reading them throw). Reading them must never
            // crash Jenni: anything odd is simply ignored.
            if (!intent.hasExtra(EXTRA_KIND)) return false;
            kind = intent.getStringExtra(EXTRA_KIND);
            text = intent.getStringExtra(EXTRA_TEXT);
            given = intent.getStringExtra(EXTRA_TOKEN);
            intent.removeExtra(EXTRA_KIND);
            intent.removeExtra(EXTRA_TEXT);
            intent.removeExtra(EXTRA_TOKEN);
        } catch (RuntimeException badExtras) {
            return false;
        }
        if (given == null) return false;
        byte[] mine = token(ctx).getBytes(StandardCharsets.UTF_8);
        boolean same = MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), mine);
        return same && push(ctx, kind, text);
    }

    /** An intent that opens Jenni and carries one handoff. */
    static Intent openIntent(Context ctx, String kind, String text) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setAction("in.jenni.agent.HANDOFF." + kind);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        i.putExtra(EXTRA_KIND, kind);
        if (text != null) i.putExtra(EXTRA_TEXT, text);
        i.putExtra(EXTRA_TOKEN, token(ctx));
        return i;
    }

    static PendingIntent openPending(Context ctx, String kind, int requestCode) {
        return PendingIntent.getActivity(ctx, requestCode, openIntent(ctx, kind, null),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** From inside the app's own process: queue, then bring Jenni to the front. */
    static void openApp(Context ctx, String kind, String text) {
        push(ctx, kind, text);
        Intent i = new Intent(ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            ctx.startActivity(i);
        } catch (Exception e) {
            // the queue is kept; it runs the next time Jenni is opened
        }
        JenniNativePlugin.ping();
    }
}
