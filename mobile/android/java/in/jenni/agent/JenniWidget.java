package in.jenni.agent;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

/**
 * Home-screen card (4×1): Jenni's mark and status, then three round buttons —
 * type, floating bubble, and a big blue mic. Every tap opens Jenni through a
 * token-checked handoff (see Handoff).
 */
public class JenniWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) mgr.updateAppWidget(id, views(ctx));
    }

    static RemoteViews views(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.jenni_widget);
        boolean on = BubbleService.isRunning();
        v.setTextViewText(R.id.jenni_w_sub, ctx.getString(on ? R.string.jenni_widget_sub_on : R.string.jenni_widget_sub_off));
        v.setImageViewResource(R.id.jenni_w_bubble, on ? R.drawable.jenni_ic_bubble_on : R.drawable.jenni_ic_bubble);
        v.setOnClickPendingIntent(R.id.jenni_w_card, Handoff.openPending(ctx, "home", 11));
        v.setOnClickPendingIntent(R.id.jenni_w_type, Handoff.openPending(ctx, "type", 12));
        v.setOnClickPendingIntent(R.id.jenni_w_bubble, Handoff.openPending(ctx, "bubble", 13));
        v.setOnClickPendingIntent(R.id.jenni_w_mic, Handoff.openPending(ctx, "voice", 14));
        return v;
    }

    /** Repaint every placed copy of both widgets (bubble on/off changed). */
    static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            if (mgr == null) return;
            int[] main = mgr.getAppWidgetIds(new ComponentName(ctx, JenniWidget.class));
            if (main != null && main.length > 0) mgr.updateAppWidget(main, views(ctx));
            int[] mic = mgr.getAppWidgetIds(new ComponentName(ctx, JenniMicWidget.class));
            if (mic != null && mic.length > 0) mgr.updateAppWidget(mic, JenniMicWidget.views(ctx));
        } catch (Exception ignored) {
            // no launcher widgets host on this phone
        }
    }
}
