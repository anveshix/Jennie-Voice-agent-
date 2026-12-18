package in.jenni.agent;

import android.accessibilityservice.AccessibilityService;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Jenni's hands on the phone (हाथ), Phase 1: fixed commands, no AI model.
 *
 * This service NEVER acts by itself:
 *   • {@link #onAccessibilityEvent} does nothing, so nothing on the screen,
 *     no notification and no message can make Jenni act;
 *   • there is no timer, alarm, job, boot start or web/AI route to {@link #run};
 *     its only caller is the bubble's हाथ button after a real finger tap;
 *   • every action first spends a one-time {@link PhoneGate.Proof}, made from
 *     that tap, the owner's checked voice and the exact words heard.
 * See mobile/android/test and phone-safety.test.js for the checks.
 */
@android.annotation.TargetApi(33)   // only used on Android 13+ (PhoneStore.voiceLockSupported)
public class JenniPhoneService extends AccessibilityService {
    private static volatile JenniPhoneService live;

    static boolean connected() {
        return live != null;
    }

    /** Turn the Android accessibility switch off from inside (used by "बंद करें"). */
    static void switchOff() {
        JenniPhoneService s = live;
        if (s != null) {
            try { s.disableSelf(); } catch (Exception ignored) { /* already off */ }
        }
    }

    @Override
    protected void onServiceConnected() {
        live = this;
    }

    @Override
    public boolean onUnbind(Intent intent) {
        live = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        live = null;
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Deliberately empty: Jenni never reacts to what appears on screen.
    }

    @Override
    public void onInterrupt() {
        // nothing is ever running in the background to interrupt
    }

    /* ── result for the bubble panel ──────────────────────────────────────── */

    enum Status { DONE, NEEDS_CONFIRM, REFUSED, NOT_FOUND, MANY, BLOCKED_APP, SENSITIVE, NOT_READY, UNSUPPORTED }

    static final class Result {
        final Status status;
        final String say;              // one line for the panel, Hindi (English)
        final String readOut;          // READ only: masked screen text
        final PhoneGate.Proof parked;  // NEEDS_CONFIRM only
        Result(Status status, String say, String readOut, PhoneGate.Proof parked) {
            this.status = status; this.say = say; this.readOut = readOut; this.parked = parked;
        }
    }

    private static Result r(Status s, String say) {
        return new Result(s, say, null, null);
    }

    /* ── the one way in ───────────────────────────────────────────────────── */

    /**
     * Run one understood command. Called only by BubbleService after the हाथ
     * (or हाँ) tap, the voice check and the words. Returns what happened.
     */
    static Result run(Context ctx, PhoneGate gate, PhoneGate.Proof proof, PhoneCommand cmd) {
        JenniPhoneService s = live;
        if (cmd == null || !cmd.understood()) return r(Status.UNSUPPORTED, "यह आदेश नहीं आता — कुछ नहीं किया (Not a phone command, nothing done)");
        if (cmd.kind == PhoneCommand.Kind.STOP) {
            gate.clear();
            PhoneStore.log(ctx, "रुकी (Stopped)", true);
            return r(Status.DONE, "रुक गई ✋ (Stopped)");
        }
        if (s == null || !PhoneStore.ready(ctx)) {
            return r(Status.NOT_READY, "फ़ोन कंट्रोल तैयार नहीं — Jenni ऐप में चालू करें (Phone control not set up)");
        }
        return s.plan(gate, proof, cmd);
    }

    private boolean unlocked() {
        KeyguardManager k = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        return k != null && !k.isKeyguardLocked();
    }

    private String frontPackage() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        return root == null || root.getPackageName() == null ? "" : root.getPackageName().toString();
    }

    /** Work out the target first (to know if it is risky), then spend the proof, then act. */
    private Result plan(PhoneGate gate, PhoneGate.Proof proof, PhoneCommand cmd) {
        String front = frontPackage();
        if (PhonePolicy.blockedPackage(front) && !PhonePolicy.escapesOnly(cmd.kind)) {
            PhoneStore.log(this, "रोका: " + cmd.heard + " (blocked app)", false);
            return r(Status.BLOCKED_APP, "इस ऐप में Jenni कुछ नहीं करती — पीछे/होम ही चलेगा (Jenni never acts in this app)");
        }
        Target t = new Target();
        switch (cmd.kind) {
            case OPEN: {
                Result bad = findApp(cmd.arg, t);
                if (bad != null) return bad;
                break;
            }
            case TAP: {
                Result bad = findButton(cmd.arg, t);
                if (bad != null) return bad;
                t.risky = PhonePolicy.riskyLabel(cmd.arg) || PhonePolicy.riskyLabel(t.label);
                break;
            }
            case TYPE: {
                Result bad = findField(t);
                if (bad != null) return bad;
                break;
            }
            case SCROLL_UP:
            case SCROLL_DOWN: {
                t.node = biggestScrollable(getRootInActiveWindow());
                if (t.node == null) return r(Status.NOT_FOUND, "यहाँ scroll करने को कुछ नहीं (Nothing to scroll)");
                break;
            }
            default:
                break;
        }
        boolean on = PhoneStore.consented(this);
        boolean enrolled = PhoneStore.enrolled(this);
        if (!gate.consume(proof, cmd.heard, t.risky, unlocked(), on, enrolled, SystemClock.uptimeMillis())) {
            if (gate.lastRefusal() == PhoneGate.Refusal.NEEDS_CONFIRM) {
                String q = "“" + (t.label.isEmpty() ? cmd.arg : t.label) + "” दबाऊँ? (Tap it?)";
                return new Result(Status.NEEDS_CONFIRM, q, null, proof);
            }
            PhoneStore.log(this, "रोका: " + cmd.heard + " (" + gate.lastRefusal() + ")", false);
            return r(Status.REFUSED, "सुरक्षा जाँच ने रोका — कुछ नहीं किया (Safety check stopped it)");
        }
        return act(cmd, t);
    }

    /** Only reached after gate.consume(...) said yes for this exact command. */
    private Result act(PhoneCommand cmd, Target t) {
        boolean ok;
        String did;
        String read = null;
        switch (cmd.kind) {
            case BACK: ok = performGlobalAction(GLOBAL_ACTION_BACK); did = "पीछे (Back)"; break;
            case HOME: ok = performGlobalAction(GLOBAL_ACTION_HOME); did = "होम (Home)"; break;
            case RECENTS: ok = performGlobalAction(GLOBAL_ACTION_RECENTS); did = "हाल के ऐप (Recent apps)"; break;
            case NOTIFICATIONS: ok = performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); did = "सूचनाएँ (Notifications)"; break;
            case SCROLL_DOWN: ok = t.node.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD); did = "नीचे scroll (Scrolled down)"; break;
            case SCROLL_UP: ok = t.node.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD); did = "ऊपर scroll (Scrolled up)"; break;
            case OPEN: ok = openApp(t.pkg); did = t.label + " खोला (Opened)"; break;
            case TAP: ok = t.node.performAction(AccessibilityNodeInfo.ACTION_CLICK); did = "“" + t.label + "” दबाया (Tapped)"; break;
            case TYPE: {
                Bundle b = new Bundle();
                b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t.label + cmd.arg);
                ok = t.node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b);
                did = "लिखा: " + cmd.arg + " (Typed, not sent)";
                break;
            }
            case READ: read = screenText(getRootInActiveWindow()); ok = !read.isEmpty(); did = "स्क्रीन पढ़ी (Read the screen)"; break;
            default: return r(Status.UNSUPPORTED, "यह आदेश नहीं आता (Not a phone command)");
        }
        PhoneStore.log(this, did, ok);
        if (!ok) return r(Status.NOT_FOUND, "नहीं हो पाया — कुछ नहीं बदला (Couldn't do it)");
        return new Result(Status.DONE, "✓ " + did, read, null);
    }

    /* ── finding things ───────────────────────────────────────────────────── */

    private static final class Target {
        AccessibilityNodeInfo node;
        String pkg = "";
        String label = "";
        boolean risky;
    }

    private Result findApp(String spoken, Target t) {
        PackageManager pm = getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps;
        try { apps = pm.queryIntentActivities(launcher, 0); } catch (Exception e) { apps = new ArrayList<>(); }
        int best = 0;
        Set<String> winners = new LinkedHashSet<>();
        String bestLabel = "";
        for (ResolveInfo ri : apps) {
            if (ri.activityInfo == null) continue;
            String label = String.valueOf(ri.loadLabel(pm));
            int score = PhoneGrammar.match(spoken, label);
            if (score == 0) continue;
            if (score > best) { best = score; winners.clear(); bestLabel = label; }
            if (score == best) winners.add(ri.activityInfo.packageName);
        }
        if (winners.isEmpty()) return r(Status.NOT_FOUND, "“" + spoken + "” ऐप नहीं मिला (App not found)");
        if (winners.size() > 1) return r(Status.MANY, "“" + spoken + "” नाम के कई ऐप — पूरा नाम बोलिए (Several apps match)");
        String pkg = winners.iterator().next();
        if (PhonePolicy.blockedPackage(pkg)) {
            PhoneStore.log(this, "रोका: " + bestLabel + " खोलना (blocked app)", false);
            return r(Status.BLOCKED_APP, bestLabel + " Jenni नहीं खोलती — इसे आप ख़ुद खोलें (Jenni never opens this app)");
        }
        t.pkg = pkg;
        t.label = bestLabel;
        return null;
    }

    private boolean openApp(String pkg) {
        Intent i = getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) return false;
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        try { startActivity(i); return true; } catch (Exception e) { return false; }
    }

    private Result findButton(String spoken, Target t) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return r(Status.NOT_FOUND, "स्क्रीन नहीं पढ़ पाई (Can't see the screen)");
        int best = 0;
        List<AccessibilityNodeInfo> winners = new ArrayList<>();
        String bestLabel = "";
        for (AccessibilityNodeInfo n : walk(root)) {
            if (!n.isVisibleToUser() || n.isPassword()) continue;
            String label = label(n);
            if (label.isEmpty()) continue;
            int score = PhoneGrammar.match(spoken, label);
            if (score == 0) continue;
            AccessibilityNodeInfo click = clickable(n);
            if (click == null || !click.isEnabled()) continue;
            if (PhonePolicy.sensitiveField(click.isPassword(), hint(click), id(click), label)) continue;
            if (score > best) { best = score; winners.clear(); bestLabel = label; }
            if (score == best && !containsSame(winners, click)) winners.add(click);
        }
        if (winners.isEmpty()) return r(Status.NOT_FOUND, "“" + spoken + "” स्क्रीन पर नहीं मिला (Not on screen)");
        if (winners.size() > 1) return r(Status.MANY, "“" + spoken + "” " + winners.size() + " जगह है — कुछ नहीं दबाया (Found several, tapped none)");
        t.node = winners.get(0);
        t.label = bestLabel;
        return null;
    }

    private Result findField(Target t) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo f = root == null ? null : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (f == null || !f.isEditable()) return r(Status.NOT_FOUND, "पहले लिखने की जगह पर टैप करें (Tap a text box first)");
        String text = f.getText() == null || f.isShowingHintText() ? "" : f.getText().toString();
        if (PhonePolicy.sensitiveField(f.isPassword(), hint(f), id(f), text)) {
            PhoneStore.log(this, "रोका: पासवर्ड/OTP जगह (sensitive field)", false);
            return r(Status.SENSITIVE, "पासवर्ड/PIN/OTP की जगह Jenni कभी नहीं भरती (Never fills passwords or OTPs)");
        }
        t.node = f;
        t.label = text.isEmpty() || text.endsWith(" ") ? text : text + " ";   // add to what is there, never wipe it
        return null;
    }

    private static boolean containsSame(List<AccessibilityNodeInfo> list, AccessibilityNodeInfo n) {
        for (AccessibilityNodeInfo m : list) if (m.equals(n)) return true;
        return false;
    }

    private static AccessibilityNodeInfo clickable(AccessibilityNodeInfo n) {
        AccessibilityNodeInfo c = n;
        for (int i = 0; c != null && i < 6; i++) {
            if (c.isClickable()) return c;
            c = c.getParent();
        }
        return null;
    }

    private static AccessibilityNodeInfo biggestScrollable(AccessibilityNodeInfo root) {
        if (root == null) return null;
        AccessibilityNodeInfo best = null;
        long area = 0;
        android.graphics.Rect r = new android.graphics.Rect();
        for (AccessibilityNodeInfo n : walk(root)) {
            if (!n.isScrollable() || !n.isVisibleToUser()) continue;
            n.getBoundsInScreen(r);
            long a = (long) r.width() * r.height();
            if (a > area) { area = a; best = n; }
        }
        return best;
    }

    private static String screenText(AccessibilityNodeInfo root) {
        if (root == null) return "";
        Set<String> seen = new LinkedHashSet<>();
        for (AccessibilityNodeInfo n : walk(root)) {
            if (!n.isVisibleToUser() || n.isPassword()) continue;
            if (PhonePolicy.sensitiveField(false, hint(n), id(n), null)) continue;
            String l = label(n);
            if (!l.isEmpty()) seen.add(l);
        }
        StringBuilder b = new StringBuilder();
        for (String s : seen) {
            if (b.length() + s.length() > 600) break;
            b.append(s).append(". ");
        }
        return PhonePolicy.maskDigits(b.toString().trim());
    }

    private static List<AccessibilityNodeInfo> walk(AccessibilityNodeInfo root) {
        List<AccessibilityNodeInfo> out = new ArrayList<>();
        ArrayDeque<AccessibilityNodeInfo> q = new ArrayDeque<>();
        q.add(root);
        while (!q.isEmpty() && out.size() < 1500) {
            AccessibilityNodeInfo n = q.poll();
            if (n == null) continue;
            out.add(n);
            for (int i = 0; i < n.getChildCount(); i++) {
                AccessibilityNodeInfo c = n.getChild(i);
                if (c != null) q.add(c);
            }
        }
        return out;
    }

    private static String label(AccessibilityNodeInfo n) {
        CharSequence t = n.getText();
        if (t != null && t.length() > 0 && !n.isShowingHintText()) return t.toString().trim();
        CharSequence d = n.getContentDescription();
        return d == null ? "" : d.toString().trim();
    }

    private static String hint(AccessibilityNodeInfo n) {
        CharSequence h = n.getHintText();
        return h == null ? "" : h.toString();
    }

    private static String id(AccessibilityNodeInfo n) {
        String v = n.getViewIdResourceName();
        return v == null ? "" : v;
    }
}
