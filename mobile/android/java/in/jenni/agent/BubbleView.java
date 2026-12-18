package in.jenni.agent;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.view.View;
import android.view.animation.LinearInterpolator;

/**
 * The floating bubble: a round blue button with Jenni's five voice bars.
 * Idle it is still; listening, the bars follow the voice level and a soft
 * ring breathes around it. Drawn in code so it stays sharp at any size.
 */
public class BubbleView extends View {
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint bar = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint shadow = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF r = new RectF();
    private final float density;
    private final float[] base = {0.34f, 0.62f, 0.9f, 0.62f, 0.34f};
    private boolean listening;
    private boolean phoneMode;      // red while phone control listens or acts
    private float level;            // 0..1 from the recogniser
    private float phase;
    private ValueAnimator pulse;

    public BubbleView(Context ctx) {
        super(ctx);
        density = ctx.getResources().getDisplayMetrics().density;
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(2f * density);
        bar.setColor(Color.WHITE);
        shadow.setColor(0x55000000);
        setContentDescription("Jenni — टैप करके बोलिए (Tap to speak)");
        setLayerType(View.LAYER_TYPE_HARDWARE, null);
    }

    public void setListening(boolean on) {
        if (listening == on) return;
        listening = on;
        if (on) {
            pulse = ValueAnimator.ofFloat(0f, 1f);
            pulse.setDuration(1400);
            pulse.setRepeatCount(ValueAnimator.INFINITE);
            pulse.setInterpolator(new LinearInterpolator());
            pulse.addUpdateListener(a -> { phase = (float) a.getAnimatedValue(); invalidate(); });
            pulse.start();
        } else {
            if (pulse != null) pulse.cancel();
            pulse = null;
            level = 0f;
            invalidate();
        }
    }

    /** Red bubble: phone control (हाथ) is listening for, checking or doing a command. */
    public void setPhoneMode(boolean on) {
        if (phoneMode == on) return;
        phoneMode = on;
        setContentDescription(on ? "Jenni हाथ — फ़ोन कंट्रोल चल रहा है (Phone control active)" : "Jenni — टैप करके बोलिए (Tap to speak)");
        invalidate();
    }

    /** A 0..1 level from Jenni's own recorder. */
    public void setLevel01(float v) {
        level = level * 0.6f + Math.max(0f, Math.min(1f, v)) * 0.4f;
        invalidate();
    }

    /** Recogniser RMS dB is roughly -2..10. */
    public void setLevel(float rmsDb) {
        float v = Math.max(0f, Math.min(1f, (rmsDb + 2f) / 12f));
        level = level * 0.6f + v * 0.4f;
        invalidate();
    }

    @Override
    protected void onDetachedFromWindow() {
        if (pulse != null) pulse.cancel();
        super.onDetachedFromWindow();
    }

    @Override
    protected void onDraw(Canvas c) {
        float w = getWidth(), h = getHeight();
        float cx = w / 2f, cy = h / 2f;
        float rad = Math.min(w, h) / 2f - 6f * density;

        if (listening) {
            float grow = rad + (4f + 8f * phase) * density;
            ring.setColor(phoneMode ? Color.argb((int) (170 * (1f - phase)), 0xF0, 0x4E, 0x4E)
                    : Color.argb((int) (150 * (1f - phase)), 0x4F, 0x8C, 0xFF));
            c.drawCircle(cx, cy, grow, ring);
        }
        c.drawCircle(cx, cy + 1.5f * density, rad, shadow);
        fill.setShader(new LinearGradient(cx, cy - rad, cx, cy + rad,
                phoneMode ? 0xFFF26B6B : (listening ? 0xFF6FA2FF : 0xFF4F8CFF),
                phoneMode ? 0xFFC62F2F : (listening ? 0xFF3463E0 : 0xFF2E5BD8), Shader.TileMode.CLAMP));
        c.drawCircle(cx, cy, rad, fill);

        float bw = rad * 0.13f, gap = rad * 0.1f;
        float total = 5 * bw + 4 * gap;
        float x = cx - total / 2f;
        float maxH = rad * 0.95f;
        for (int i = 0; i < 5; i++) {
            float wave = listening ? (0.55f + 0.45f * (float) Math.abs(Math.sin((phase * 2 * Math.PI) + i * 0.9))) : 1f;
            float k = listening ? Math.max(0.25f, Math.min(1f, base[i] * (0.6f + level * 0.9f) * wave + 0.12f)) : base[i];
            float bh = maxH * k;
            r.set(x, cy - bh / 2f, x + bw, cy + bh / 2f);
            c.drawRoundRect(r, bw / 2f, bw / 2f, bar);
            x += bw + gap;
        }
    }
}
