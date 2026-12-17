package in.jenni.agent;

import android.animation.ValueAnimator;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.view.animation.OvershootInterpolator;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;

/**
 * Jenni's floating bubble over every app.
 *
 *  • tap: a small panel opens at the bottom and Jenni listens (the phone's own
 *    speech service, Hindi or English). The words show live; then
 *    "Jenni से करवाओ" hands them to Jenni, "✎ बदलो" opens them for editing,
 *    "Copy" copies them for the app you are in.
 *  • drag: move it anywhere; let go and it glides to the nearest edge.
 *  • drag onto the ✕ at the bottom: the bubble turns off.
 *  • long-press: opens Jenni.
 *
 * Patterns (not code) follow two Apache-2.0 libraries: TorryDo/Floating-Bubble-View
 * and recruit-lifestyle/FloatingView. See CREDITS.md.
 */
public class BubbleService extends Service {
    public static final String ACTION_SHOW = "in.jenni.agent.bubble.SHOW";
    public static final String ACTION_LISTEN = "in.jenni.agent.bubble.LISTEN";
    public static final String ACTION_STOP = "in.jenni.agent.bubble.STOP";
    static final String KEY_ON = "bubble_on";
    static final String KEY_LANG = "voice_lang";
    private static final String KEY_X = "bubble_x";
    private static final String KEY_Y = "bubble_y";
    private static final String CHANNEL = "jenni_bubble";
    private static final int NOTE_ID = 4207;

    private static volatile boolean running;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WindowManager wm;
    private BubbleView bubble;
    private WindowManager.LayoutParams bubbleLp;
    private CloseTargetView close;
    private WindowManager.LayoutParams closeLp;
    private View panel;
    private SpeechRecognizer recognizer;
    private boolean listening;
    private String heard = "";
    private float density;
    private int size;
    private final Runnable dim = () -> { if (bubble != null && !listening && panel == null) bubble.animate().alpha(0.6f).setDuration(400).start(); };

    public static boolean isRunning() {
        return running;
    }

    static String voiceLang(Context ctx) {
        String l = Handoff.prefs(ctx).getString(KEY_LANG, "hi-IN");
        return "en-IN".equals(l) ? "en-IN" : "hi-IN";
    }

    /** Start (or poke) the service. Returns false if Android refused to start it. */
    static boolean start(Context ctx, String action) {
        Intent i = new Intent(ctx, BubbleService.class).setAction(action);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
            else ctx.startService(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        density = getResources().getDisplayMetrics().density;
        size = Math.round(60 * density);
        makeChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!goForeground(false)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent != null && intent.getAction() != null ? intent.getAction() : ACTION_SHOW;
        if (ACTION_STOP.equals(action) || !JenniNativePlugin.canOverlay(this)) {
            if (!ACTION_STOP.equals(action)) Handoff.openApp(this, "bubble", null);
            turnOff(ACTION_STOP.equals(action));
            return START_NOT_STICKY;
        }
        if (intent == null && !Handoff.prefs(this).getBoolean(KEY_ON, false)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        showBubble();
        JenniWidget.refreshAll(this);
        // Never listen behind the lock screen: the panel would be hidden there.
        if (ACTION_LISTEN.equals(action) && !phoneLocked()) main.postDelayed(this::openPanelAndListen, 120);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        main.removeCallbacksAndMessages(null);
        stopRecognizer();
        removeView(panel);
        panel = null;
        removeView(close);
        close = null;
        removeView(bubble);
        bubble = null;
        JenniWidget.refreshAll(this);
        super.onDestroy();
    }

    /* ── foreground notification ─────────────────────────────────────────── */

    private void makeChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, getString(R.string.jenni_bubble_channel), NotificationManager.IMPORTANCE_LOW);
        ch.setDescription(getString(R.string.jenni_bubble_channel_desc));
        ch.setShowBadge(false);
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.createNotificationChannel(ch);
    }

    private Notification buildNote() {
        int imm = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open = Handoff.openPending(this, "home", 41);
        PendingIntent listen = PendingIntent.getService(this, 42, new Intent(this, BubbleService.class).setAction(ACTION_LISTEN), imm);
        PendingIntent stop = PendingIntent.getService(this, 43, new Intent(this, BubbleService.class).setAction(ACTION_STOP), imm);
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.jenni_stat)
                .setContentTitle(getString(R.string.jenni_bubble_note_title))
                .setContentText(getString(R.string.jenni_bubble_note_text))
                .setContentIntent(open)
                .setOngoing(true)
                .setShowWhen(false)
                .setColor(0xFF4F8CFF)
                .addAction(speakAction(listen))
                .addAction(new Notification.Action.Builder(null, getString(R.string.jenni_action_stop), stop).build());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    /** "Speak" on the notification: on a locked phone it first asks for the unlock. */
    private Notification.Action speakAction(PendingIntent listen) {
        Notification.Action.Builder a = new Notification.Action.Builder(null, getString(R.string.jenni_action_speak), listen);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) a.setAuthenticationRequired(true);
        return a.build();
    }

    private boolean phoneLocked() {
        KeyguardManager k = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        return k != null && k.isKeyguardLocked();
    }

    /**
     * Android 14+ wants a reason for a foreground service. The bubble itself is
     * a "special use" (a floating shortcut); while it is listening it adds the
     * microphone type, which Android only allows with the mic permission.
     */
    private boolean goForeground(boolean withMic) {
        Notification n = buildNote();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
                if (withMic && JenniNativePlugin.hasMic(this)) {
                    try {
                        startForeground(NOTE_ID, n, type | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
                        return true;
                    } catch (Exception micRefused) {
                        // fall through to the plain bubble type
                    }
                }
                startForeground(NOTE_ID, n, type);
            } else {
                startForeground(NOTE_ID, n);
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void turnOff(boolean byUser) {
        if (byUser) Handoff.prefs(this).edit().putBoolean(KEY_ON, false).apply();
        running = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        stopSelf();
    }

    /* ── windows ─────────────────────────────────────────────────────────── */

    private static int overlayType() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
    }

    private Rect screen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowMetrics m = wm.getCurrentWindowMetrics();
            return m.getBounds();
        }
        DisplayMetrics dm = getResources().getDisplayMetrics();
        return new Rect(0, 0, dm.widthPixels, dm.heightPixels);
    }

    private void removeView(View v) {
        if (v == null) return;
        try { wm.removeViewImmediate(v); } catch (Exception ignored) { /* already gone */ }
    }

    private void showBubble() {
        if (bubble != null) return;
        bubble = new BubbleView(this);
        bubbleLp = new WindowManager.LayoutParams(size, size, overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        bubbleLp.gravity = Gravity.TOP | Gravity.START;
        Rect s = screen();
        SharedPreferences p = Handoff.prefs(this);
        bubbleLp.x = p.getInt(KEY_X, s.width() - size - Math.round(6 * density));
        bubbleLp.y = p.getInt(KEY_Y, Math.round(s.height() * 0.55f));
        keepOnScreen(s);
        bubble.setOnTouchListener(new Drag());
        try {
            wm.addView(bubble, bubbleLp);
        } catch (Exception e) {
            bubble = null;
            Handoff.openApp(this, "bubble", null);
            turnOff(false);
            return;
        }
        bubble.setAlpha(0f);
        bubble.setScaleX(0.6f);
        bubble.setScaleY(0.6f);
        bubble.animate().alpha(1f).scaleX(1f).scaleY(1f).setInterpolator(new OvershootInterpolator()).setDuration(260).start();
        scheduleDim();
    }

    private void keepOnScreen(Rect s) {
        int margin = Math.round(4 * density);
        bubbleLp.x = Math.max(margin - size / 3, Math.min(bubbleLp.x, s.width() - size + size / 3 - margin));
        bubbleLp.y = Math.max(Math.round(24 * density), Math.min(bubbleLp.y, s.height() - size - Math.round(96 * density)));
    }

    private void scheduleDim() {
        main.removeCallbacks(dim);
        main.postDelayed(dim, 4000);
    }

    private void wake() {
        main.removeCallbacks(dim);
        if (bubble != null) bubble.animate().alpha(1f).setDuration(120).start();
    }

    private void showClose() {
        if (close != null) return;
        int d = Math.round(72 * density);
        close = new CloseTargetView(this);
        closeLp = new WindowManager.LayoutParams(d, d, overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT);
        closeLp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        closeLp.y = Math.round(56 * density);
        try {
            wm.addView(close, closeLp);
            close.setAlpha(0f);
            close.setTranslationY(40 * density);
            close.animate().alpha(1f).translationY(0f).setDuration(180).start();
        } catch (Exception e) {
            close = null;
        }
    }

    private void hideClose() {
        final View c = close;
        close = null;
        if (c == null) return;
        c.animate().alpha(0f).translationY(40 * density).setDuration(150).withEndAction(() -> removeView(c)).start();
    }

    /** Centre of the ✕ target in screen pixels, from where Android really put it. */
    private float[] closeCentre() {
        int[] at = new int[2];
        close.getLocationOnScreen(at);
        return new float[]{at[0] + close.getWidth() / 2f, at[1] + close.getHeight() / 2f};
    }

    private void glideToEdge() {
        Rect s = screen();
        final int startX = bubbleLp.x;
        int margin = Math.round(6 * density);
        final int endX = (startX + size / 2) < s.width() / 2 ? margin : s.width() - size - margin;
        ValueAnimator a = ValueAnimator.ofFloat(0f, 1f);
        a.setDuration(320);
        a.setInterpolator(new OvershootInterpolator(1.1f));
        a.addUpdateListener(v -> {
            if (bubble == null) return;
            float f = (float) v.getAnimatedValue();
            bubbleLp.x = Math.round(startX + (endX - startX) * f);
            try { wm.updateViewLayout(bubble, bubbleLp); } catch (Exception ignored) { /* gone */ }
        });
        a.start();
        keepOnScreen(s);
        Handoff.prefs(this).edit().putInt(KEY_X, endX).putInt(KEY_Y, bubbleLp.y).apply();
    }

    private class Drag implements View.OnTouchListener {
        private float downX, downY;
        private int startX, startY;
        private boolean dragging, longDone, overClose;
        private final int slop = ViewConfiguration.get(BubbleService.this).getScaledTouchSlop();
        private final Runnable longPress = () -> {
            if (dragging) return;
            longDone = true;
            if (bubble != null) bubble.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            closePanel();
            Handoff.openApp(BubbleService.this, "home", null);
        };

        @Override
        public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    wake();
                    downX = e.getRawX();
                    downY = e.getRawY();
                    startX = bubbleLp.x;
                    startY = bubbleLp.y;
                    dragging = false;
                    longDone = false;
                    overClose = false;
                    v.animate().scaleX(0.92f).scaleY(0.92f).setDuration(90).start();
                    main.postDelayed(longPress, ViewConfiguration.getLongPressTimeout());
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                    if (!dragging && Math.hypot(dx, dy) > slop) {
                        dragging = true;
                        main.removeCallbacks(longPress);
                        v.animate().scaleX(1f).scaleY(1f).setDuration(90).start();
                        if (panel != null) closePanel();
                        showClose();
                    }
                    if (!dragging) return true;
                    bubbleLp.x = Math.round(startX + dx);
                    bubbleLp.y = Math.round(startY + dy);
                    if (close != null && close.getWidth() > 0) {
                        float[] c = closeCentre();
                        boolean near = Math.hypot(e.getRawX() - c[0], e.getRawY() - c[1]) < 80 * density;
                        if (near != overClose) {
                            overClose = near;
                            close.setHot(near);
                            v.animate().scaleX(near ? 0.8f : 1f).scaleY(near ? 0.8f : 1f).setDuration(90).start();
                            if (near) v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                        }
                    }
                    try { wm.updateViewLayout(bubble, bubbleLp); } catch (Exception ignored) { /* gone */ }
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    main.removeCallbacks(longPress);
                    v.animate().scaleX(1f).scaleY(1f).setDuration(90).start();
                    if (dragging) {
                        hideClose();
                        if (overClose) {
                            buzz();
                            Toast.makeText(BubbleService.this, R.string.jenni_bubble_off_toast, Toast.LENGTH_SHORT).show();
                            turnOff(true);
                        } else {
                            glideToEdge();
                        }
                    } else if (!longDone && e.getActionMasked() == MotionEvent.ACTION_UP) {
                        v.performClick();
                        onTap();
                    }
                    scheduleDim();
                    return true;
                default:
                    return false;
            }
        }
    }

    private void buzz() {
        try {
            Vibrator vib = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (vib == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) vib.vibrate(VibrationEffect.createOneShot(30, VibrationEffect.DEFAULT_AMPLITUDE));
            else vib.vibrate(30);
        } catch (Exception ignored) { /* no vibrator */ }
    }

    private void onTap() {
        if (listening) {
            if (recognizer != null) recognizer.stopListening();
            return;
        }
        if (panel != null) {
            closePanel();
            return;
        }
        openPanelAndListen();
    }

    /* ── listening panel ─────────────────────────────────────────────────── */

    private void openPanelAndListen() {
        if (bubble == null) showBubble();
        if (!JenniNativePlugin.hasMic(this) || !SpeechRecognizer.isRecognitionAvailable(this)) {
            // Jenni's own voice mode can ask for the mic and use its own speech engine
            Handoff.openApp(this, "voice", null);
            return;
        }
        if (panel == null) addPanel();
        startListening();
    }

    private void addPanel() {
        panel = LayoutInflater.from(this).inflate(R.layout.jenni_panel, null);
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.BOTTOM;
        lp.y = Math.round(12 * density);
        lp.horizontalMargin = 0f;
        panel.findViewById(R.id.jenni_close).setOnClickListener(v -> closePanel());
        panel.findViewById(R.id.jenni_lang).setOnClickListener(v -> toggleLang());
        panel.findViewById(R.id.jenni_retry).setOnClickListener(v -> startListening());
        panel.findViewById(R.id.jenni_send).setOnClickListener(v -> handOver("text"));
        panel.findViewById(R.id.jenni_edit).setOnClickListener(v -> handOver("edit"));
        panel.findViewById(R.id.jenni_copy).setOnClickListener(v -> copyHeard());
        paintLang();
        try {
            wm.addView(panel, lp);
            panel.setAlpha(0f);
            panel.setTranslationY(60 * density);
            panel.animate().alpha(1f).translationY(0f).setDuration(200).start();
        } catch (Exception e) {
            panel = null;
            Handoff.openApp(this, "voice", null);
        }
    }

    private void closePanel() {
        stopRecognizer();
        final View p = panel;
        panel = null;
        heard = "";
        if (p != null) p.animate().alpha(0f).translationY(60 * density).setDuration(150).withEndAction(() -> removeView(p)).start();
        if (bubble != null) bubble.setListening(false);
        goForeground(false);
        scheduleDim();
    }

    private void setStatus(int textRes) {
        if (panel == null) return;
        ((TextView) panel.findViewById(R.id.jenni_status)).setText(textRes);
    }

    private void setHeard(String text) {
        heard = text == null ? "" : text.trim();
        if (panel == null) return;
        TextView t = panel.findViewById(R.id.jenni_text);
        if (heard.isEmpty()) {
            t.setText(R.string.jenni_panel_placeholder);
            t.setAlpha(0.55f);
        } else {
            t.setText(heard);
            t.setAlpha(1f);
        }
        boolean has = !heard.isEmpty();
        panel.findViewById(R.id.jenni_send).setEnabled(has && !listening);
        panel.findViewById(R.id.jenni_edit).setEnabled(has && !listening);
        panel.findViewById(R.id.jenni_copy).setEnabled(has && !listening);
        panel.findViewById(R.id.jenni_send).setAlpha(has && !listening ? 1f : 0.45f);
        panel.findViewById(R.id.jenni_edit).setAlpha(has && !listening ? 1f : 0.45f);
        panel.findViewById(R.id.jenni_copy).setAlpha(has && !listening ? 1f : 0.45f);
    }

    private void paintLang() {
        if (panel == null) return;
        ((TextView) panel.findViewById(R.id.jenni_lang)).setText("en-IN".equals(voiceLang(this)) ? "EN" : "हिं");
    }

    private void toggleLang() {
        String next = "en-IN".equals(voiceLang(this)) ? "hi-IN" : "en-IN";
        Handoff.prefs(this).edit().putString(KEY_LANG, next).apply();
        paintLang();
        startListening();
    }

    private void handOver(String kind) {
        String text = heard;
        if (text.isEmpty()) return;
        closePanel();
        Handoff.openApp(this, kind, text);
    }

    private void copyHeard() {
        if (heard.isEmpty()) return;
        ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Jenni", heard));
        if (Build.VERSION.SDK_INT < 33) Toast.makeText(this, R.string.jenni_copied, Toast.LENGTH_SHORT).show();
        closePanel();
    }

    private void stopRecognizer() {
        listening = false;
        if (recognizer != null) {
            try { recognizer.cancel(); } catch (Exception ignored) { /* already stopped */ }
            try { recognizer.destroy(); } catch (Exception ignored) { /* already gone */ }
            recognizer = null;
        }
    }

    private void startListening() {
        stopRecognizer();
        goForeground(true);
        try {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
        } catch (Exception e) {
            recognizer = null;
        }
        if (recognizer == null) {
            closePanel();
            Handoff.openApp(this, "voice", null);
            return;
        }
        recognizer.setRecognitionListener(new Listener());
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        String lang = voiceLang(this);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
        listening = true;
        setHeard("");
        setStatus(R.string.jenni_panel_listening);
        if (panel != null) panel.findViewById(R.id.jenni_retry).setVisibility(View.GONE);
        if (bubble != null) bubble.setListening(true);
        wake();
        try {
            recognizer.startListening(i);
        } catch (Exception e) {
            listening = false;
            closePanel();
            Handoff.openApp(this, "voice", null);
        }
    }

    private void doneListening(int statusRes) {
        listening = false;
        if (bubble != null) bubble.setListening(false);
        setStatus(statusRes);
        setHeard(heard);
        if (panel != null) panel.findViewById(R.id.jenni_retry).setVisibility(View.VISIBLE);
        goForeground(false);
        scheduleDim();
    }

    private static String first(Bundle b) {
        if (b == null) return "";
        ArrayList<String> list = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0);
    }

    private class Listener implements RecognitionListener {
        @Override public void onReadyForSpeech(Bundle params) { setStatus(R.string.jenni_panel_speak); }
        @Override public void onBeginningOfSpeech() { setStatus(R.string.jenni_panel_listening); }
        @Override public void onRmsChanged(float rmsdB) { if (bubble != null) bubble.setLevel(rmsdB); }
        @Override public void onBufferReceived(byte[] buffer) { }
        @Override public void onEndOfSpeech() { setStatus(R.string.jenni_panel_thinking); }
        @Override public void onEvent(int eventType, Bundle params) { }

        @Override
        public void onPartialResults(Bundle partial) {
            String t = first(partial);
            if (!t.isEmpty()) setHeard(t);
        }

        @Override
        public void onResults(Bundle results) {
            String t = first(results);
            if (!t.isEmpty()) heard = t.trim();
            doneListening(heard.isEmpty() ? R.string.jenni_panel_nothing : R.string.jenni_panel_ready);
        }

        @Override
        public void onError(int error) {
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                closePanel();
                Handoff.openApp(BubbleService.this, "voice", null);
                return;
            }
            if (!listening) return;           // a cancel we asked for
            if (error == SpeechRecognizer.ERROR_CLIENT && !heard.isEmpty()) {
                doneListening(R.string.jenni_panel_ready);
                return;
            }
            int msg;
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                msg = heard.isEmpty() ? R.string.jenni_panel_nothing : R.string.jenni_panel_ready;
            } else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT
                    || error == SpeechRecognizer.ERROR_SERVER) {
                msg = R.string.jenni_panel_network;
            } else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                msg = R.string.jenni_panel_busy;
            } else {
                msg = R.string.jenni_panel_error;
            }
            doneListening(msg);
        }
    }
}
