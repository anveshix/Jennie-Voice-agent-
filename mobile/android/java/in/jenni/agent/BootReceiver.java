package in.jenni.agent;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart or an app update, bring the bubble back if it was on. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        if (!Handoff.prefs(ctx).getBoolean(BubbleService.KEY_ON, false)) return;
        if (!JenniNativePlugin.canOverlay(ctx)) return;
        BubbleService.start(ctx, BubbleService.ACTION_SHOW);
        JenniWidget.refreshAll(ctx);
    }
}
