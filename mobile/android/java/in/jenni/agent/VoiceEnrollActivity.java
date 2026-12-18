package in.jenni.agent;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Turning phone control on (फ़ोन कंट्रोल चालू करना), in this order:
 *   1. what it does and what it never does, and the owner's "मैं सहमत हूँ";
 *   2. the phone's own screen lock (PIN, pattern or fingerprint), so only the
 *      phone's owner can teach Jenni a voice;
 *   3. five short sentences, from which the owner's voice template is made
 *      on the phone (no audio is kept);
 *   4. the Android accessibility switch, which only the owner can flip.
 * Opened only from the Jenni app's own screen, never by a handoff or a link.
 */
@android.annotation.TargetApi(33)   // only used on Android 13+ (PhoneStore.voiceLockSupported)
public class VoiceEnrollActivity extends Activity {
    private static final int REQ_MIC = 7311;
    static final String[] LINES = {
            "Jenni, WhatsApp खोलो और नीचे scroll करो",
            "आज स्कूल में बच्चों की परीक्षा है",
            "Jenni, पीछे जाओ और home screen पर चलो",
            "एक, दो, तीन, चार, पाँच, छह, सात, आठ",
            "Good morning, आज का काम शुरू करते हैं"
    };

    private LinearLayout box;
    private TextView title, body, line;
    private Button main, second;
    private final List<double[]> samples = new ArrayList<>();
    private VoiceCapture capture;
    private boolean unlocked;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);   // no screenshots of this screen
        build();
        if (!PhoneStore.voiceLockSupported()) {
            show("इस फ़ोन पर नहीं चलेगा (Not supported)",
                    "आवाज़-लॉक के लिए Android 13 या नया चाहिए. सुरक्षा के लिए पुराने Android पर फ़ोन कंट्रोल बंद रहता है (Phone control needs Android 13+ for the voice lock).",
                    null, "ठीक है (OK)", v -> finish(), null, null);
            return;
        }
        disclosure();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (unlocked && samples.size() >= LINES.length && PhoneStore.enrolled(this)) finishScreen();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (capture != null) { capture.cancel(); capture = null; }
    }

    /* ── screens ── */

    private void disclosure() {
        show("Jenni हाथ — फ़ोन कंट्रोल (Phone control)",
                getString(R.string.jenni_phone_desc)
                        + "\n\nचालू करने के लिए: फ़ोन का स्क्रीन लॉक, फिर 5 छोटे वाक्य बोलकर आपकी आवाज़ सिखानी होगी (Needs your screen lock, then 5 short sentences in your voice)."
                        + "\n\nकभी भी बंद करें: Jenni ऐप → Home → फ़ोन कंट्रोल → बंद करें.",
                null, "मैं सहमत हूँ (I agree)", v -> askScreenLock(), "नहीं (No)", v -> finish());
    }

    private void askScreenLock() {
        if (!PhoneStore.deviceSecure(this)) {
            show("पहले स्क्रीन लॉक लगाइए (Set a screen lock first)",
                    "फ़ोन पर PIN, pattern या password न हो तो कोई भी फ़ोन उठाकर Jenni को अपनी आवाज़ सिखा सकता है. Settings → Security में स्क्रीन लॉक लगाइए, फिर यहाँ लौटिए.",
                    null, "Settings खोलें", v -> openSecurity(), "बाद में", v -> finish());
            return;
        }
        BiometricPrompt p = new BiometricPrompt.Builder(this)
                .setTitle("Jenni हाथ चालू करें")
                .setSubtitle("फ़ोन का लॉक डालिए (Confirm it's you)")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG
                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build();
        p.authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                unlocked = true;
                askMic();
            }
            @Override public void onAuthenticationError(int code, CharSequence msg) {
                show("रुक गया (Stopped)", "फ़ोन का लॉक पक्का नहीं हुआ, इसलिए कुछ नहीं बदला (Lock not confirmed, nothing changed).",
                        null, "फिर से (Try again)", v -> askScreenLock(), "बंद करें", v -> finish());
            }
        });
    }

    private void askMic() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { nextLine(); return; }
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code != REQ_MIC) return;
        if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) nextLine();
        else show("माइक की अनुमति चाहिए (Mic needed)", "आवाज़ सिखाने के लिए माइक ज़रूरी है.", null,
                "फिर से (Try again)", v -> askMic(), "बंद करें", v -> finish());
    }

    private void nextLine() {
        int i = samples.size();
        if (i >= LINES.length) { save(); return; }
        show("आवाज़ सिखाइए " + (i + 1) + "/" + LINES.length + " (Teach your voice)",
                "शांत जगह पर, फ़ोन से एक हाथ दूर, सामान्य आवाज़ में बोलिए (Quiet place, normal voice). बटन दबाकर यह पढ़िए:",
                "“" + LINES[i] + "”", "🎤 बोलूँ (Record)", v -> record(), "बंद करें", v -> finish());
    }

    private void record() {
        main.setEnabled(false);
        main.setText("सुन रही हूँ… (Listening)");
        capture = new VoiceCapture();
        capture.start(new VoiceCapture.Listener() {
            @Override public void level(float v) { }
            @Override public void done(short[] pcm, boolean micFailed) {
                capture = null;
                main.setEnabled(true);
                if (pcm == null) { retry(micFailed ? "माइक नहीं खुला (Mic busy)" : "कुछ सुनाई नहीं दिया (Didn't hear you)"); return; }
                new Thread(() -> {
                    double[] f = VoicePrint.features(pcm);
                    runOnUiThread(() -> {
                        if (f == null) { retry("थोड़ा लंबा और साफ़ बोलिए (A little longer and clearer)"); return; }
                        samples.add(f);
                        nextLine();
                    });
                }, "jenni-enrol").start();
            }
        });
    }

    private void retry(String why) {
        int i = samples.size();
        show("फिर से " + (i + 1) + "/" + LINES.length + " (Again)", why, "“" + LINES[i] + "”",
                "🎤 बोलूँ (Record)", v -> record(), "बंद करें", v -> finish());
    }

    private void save() {
        VoicePrint.Template t = VoicePrint.enrol(samples);
        if (t == null || !unlocked) {
            samples.clear();
            show("फिर से करना होगा (Start again)", "आवाज़ का नमूना ठीक नहीं बना.", null,
                    "शुरू करें", v -> nextLine(), "बंद करें", v -> finish());
            return;
        }
        PhoneStore.saveOwner(this, t);
        finishScreen();
    }

    private void finishScreen() {
        boolean on = PhoneStore.serviceOn(this);
        if (on) {
            show("तैयार ✓ (Ready)",
                    "अब किसी भी ऐप में bubble टैप करें, ✋ हाथ दबाएँ और बोलें, जैसे “WhatsApp खोलो”, “पीछे जाओ”, “नीचे scroll करो”, “Search पर टैप करो”. रोकने के लिए bubble दोबारा टैप करें या “रुको” बोलें.",
                    null, "ठीक है (Done)", v -> finish(), null, null);
            return;
        }
        show("आख़िरी कदम: Accessibility (Last step)",
                "आवाज़ सीख ली ✓. अब Settings → Accessibility → Jenni हाथ → On करें.\n\n"
                        + "अगर स्विच धूसर (grey) हो और \"Restricted setting\" लिखा आए: पहले \"App info\" खोलें → ऊपर ⋮ → \"Allow restricted settings\" → फिर लौटकर स्विच On करें. यह Android की सुरक्षा है, एक बार करना होता है.",
                null, "Accessibility खोलें", v -> openAccessibility(), "App info खोलें", v -> openAppInfo());
    }

    /* ── helpers ── */

    private void openSecurity() {
        try { startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS)); } catch (Exception e) { startActivity(new Intent(Settings.ACTION_SETTINGS)); }
    }

    private void openAccessibility() {
        try { startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); } catch (Exception ignored) { /* none */ }
    }

    private void openAppInfo() {
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        } catch (Exception ignored) { /* none */ }
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private void build() {
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(0xFF0B0F17);
        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22), dp(40), dp(22), dp(28));
        sv.addView(box);
        title = text(22, true, 0xFFE8ECF4);
        body = text(15, false, 0xFFB7C1D3);
        line = text(20, true, 0xFF9CC2FF);
        line.setGravity(Gravity.CENTER);
        line.setPadding(dp(8), dp(22), dp(8), dp(22));
        main = new Button(this);
        second = new Button(this);
        main.setAllCaps(false);
        second.setAllCaps(false);
        main.setTextColor(Color.WHITE);
        main.setBackgroundColor(0xFF2E5BD8);
        second.setTextColor(0xFFE8ECF4);
        second.setBackgroundColor(0x00000000);
        TextView credit = text(11, false, 0xFF6B778C);
        credit.setTypeface(Typeface.defaultFromStyle(Typeface.ITALIC));
        credit.setText("© PP Creations - Paras Pranav - PGT Comm.");
        credit.setPadding(0, dp(24), 0, 0);
        box.addView(title);
        box.addView(body);
        box.addView(line);
        box.addView(main, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)));
        box.addView(second, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(48)));
        box.addView(credit);
        setContentView(sv);
    }

    private TextView text(int sp, boolean bold, int color) {
        TextView t = new TextView(this);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(dp(3), 1f);
        t.setPadding(0, 0, 0, dp(14));
        return t;
    }

    private void show(String t, String b, String l, String mainText, View.OnClickListener onMain,
                      String secondText, View.OnClickListener onSecond) {
        title.setText(t);
        body.setText(b);
        line.setVisibility(l == null ? View.GONE : View.VISIBLE);
        line.setText(l == null ? "" : l);
        main.setText(mainText);
        main.setEnabled(true);
        main.setOnClickListener(onMain);
        second.setVisibility(secondText == null ? View.GONE : View.VISIBLE);
        second.setText(secondText == null ? "" : secondText);
        second.setOnClickListener(onSecond);
    }
}
