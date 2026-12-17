package in.jenni.agent;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;

/** The round ✕ at the bottom of the screen; drop the bubble on it to turn it off. */
public class CloseTargetView extends View {
    private final Paint disc = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint cross = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float density;
    private boolean hot;

    public CloseTargetView(Context ctx) {
        super(ctx);
        density = ctx.getResources().getDisplayMetrics().density;
        edge.setStyle(Paint.Style.STROKE);
        edge.setStrokeWidth(2f * density);
        cross.setStrokeWidth(3f * density);
        cross.setStrokeCap(Paint.Cap.ROUND);
        cross.setColor(0xFFFFFFFF);
    }

    public void setHot(boolean on) {
        if (hot == on) return;
        hot = on;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas c) {
        float cx = getWidth() / 2f, cy = getHeight() / 2f;
        float rad = Math.min(getWidth(), getHeight()) / 2f - 4f * density;
        if (!hot) rad *= 0.82f;
        disc.setColor(hot ? 0xF0E5666E : 0xD0121826);
        edge.setColor(hot ? 0xFFFFFFFF : 0x66E8ECF4);
        c.drawCircle(cx, cy, rad, disc);
        c.drawCircle(cx, cy, rad, edge);
        float s = rad * 0.32f;
        c.drawLine(cx - s, cy - s, cx + s, cy + s, cross);
        c.drawLine(cx - s, cy + s, cx + s, cy - s, cross);
    }
}
