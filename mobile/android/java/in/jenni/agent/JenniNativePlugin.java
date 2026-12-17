package in.jenni.agent;

import android.Manifest;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

/**
 * The page's door to the Android side: window.Capacitor.Plugins.JenniNative.
 * See docs/native.js for the JavaScript half.
 */
@CapacitorPlugin(name = "JenniNative")
public class JenniNativePlugin extends Plugin {
    private static WeakReference<JenniNativePlugin> current = new WeakReference<>(null);
    private static final int REQ_PERMS = 7301;

    @Override
    public void load() {
        current = new WeakReference<>(this);
    }

    /** Tell the page there is work waiting (it then calls consume()). */
    static void ping() {
        JenniNativePlugin p = current.get();
        if (p == null) return;
        try {
            p.notifyListeners("handoff", new JSObject());
        } catch (Exception ignored) {
            // the page reads the queue on resume anyway
        }
    }

    static boolean canOverlay(Context ctx) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx);
    }

    static boolean hasMic(Context ctx) {
        return ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean canPinWidgets(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        AppWidgetManager m = ctx.getSystemService(AppWidgetManager.class);
        return m != null && m.isRequestPinAppWidgetSupported();
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        JSObject r = new JSObject();
        r.put("available", true);
        r.put("overlay", canOverlay(ctx));
        r.put("running", BubbleService.isRunning());
        r.put("mic", hasMic(ctx));
        r.put("widgets", canPinWidgets(ctx));
        r.put("recognizer", SpeechRecognizer.isRecognitionAvailable(ctx));
        r.put("lang", BubbleService.voiceLang(ctx));
        call.resolve(r);
    }

    @PluginMethod
    public void startBubble(PluginCall call) {
        Context ctx = getContext();
        JSObject r = new JSObject();
        if (!canOverlay(ctx)) {
            openOverlay();
            r.put("started", false);
            r.put("needs", "overlay");
            call.resolve(r);
            return;
        }
        askRuntimePermissions();
        Handoff.prefs(ctx).edit().putBoolean(BubbleService.KEY_ON, true).apply();
        boolean ok = BubbleService.start(ctx, BubbleService.ACTION_SHOW);
        r.put("started", ok);
        if (!ok) r.put("needs", "service");
        call.resolve(r);
    }

    @PluginMethod
    public void stopBubble(PluginCall call) {
        Context ctx = getContext();
        Handoff.prefs(ctx).edit().putBoolean(BubbleService.KEY_ON, false).apply();
        ctx.stopService(new Intent(ctx, BubbleService.class));
        JenniWidget.refreshAll(ctx);
        JSObject r = new JSObject();
        r.put("stopped", true);
        call.resolve(r);
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        openOverlay();
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void setVoiceLang(PluginCall call) {
        String lang = call.getString("lang", "hi-IN");
        if (!"en-IN".equals(lang) && !"hi-IN".equals(lang)) lang = lang != null && lang.startsWith("en") ? "en-IN" : "hi-IN";
        Handoff.prefs(getContext()).edit().putString(BubbleService.KEY_LANG, lang).apply();
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void pinWidget(PluginCall call) {
        Context ctx = getContext();
        boolean asked = false;
        if (canPinWidgets(ctx)) {
            Class<?> cls = "mic".equals(call.getString("which", "main")) ? JenniMicWidget.class : JenniWidget.class;
            try {
                AppWidgetManager m = ctx.getSystemService(AppWidgetManager.class);
                asked = m.requestPinAppWidget(new ComponentName(ctx, cls), null, null);
            } catch (Exception e) {
                asked = false;
            }
        }
        JSObject r = new JSObject();
        r.put("asked", asked);
        call.resolve(r);
    }

    @PluginMethod
    public void consume(PluginCall call) {
        JSONArray items = Handoff.drain(getContext());
        JSObject r = new JSObject();
        try {
            r.put("items", new JSArray(items.toString()));
        } catch (Exception e) {
            r.put("items", new JSArray());
        }
        call.resolve(r);
    }

    private void openOverlay() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + ctx.getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(i);
        } catch (Exception e) {
            Intent all = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
            all.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { ctx.startActivity(all); } catch (Exception ignored) { /* nothing more to try */ }
        }
    }

    /** The bubble listens with the phone's own speech service and shows a notification. */
    private void askRuntimePermissions() {
        if (getActivity() == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        Context ctx = getContext();
        List<String> want = new ArrayList<>();
        if (!hasMic(ctx)) want.add(Manifest.permission.RECORD_AUDIO);
        if (Build.VERSION.SDK_INT >= 33
                && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            want.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (want.isEmpty()) return;
        try {
            getActivity().requestPermissions(want.toArray(new String[0]), REQ_PERMS);
        } catch (Exception ignored) {
            // the bubble still works; listening falls back to the app
        }
    }
}
