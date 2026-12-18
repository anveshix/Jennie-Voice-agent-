package in.jenni.agent;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;

/** One-tap mic (1×1): opens Jenni straight into voice mode. */
public class JenniMicWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) mgr.updateAppWidget(id, views(ctx));
    }

    static RemoteViews views(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.jenni_widget_mic);
        v.setOnClickPendingIntent(R.id.jenni_wm_root, Handoff.openPending(ctx, "voice", 21));
        return v;
    }
}
