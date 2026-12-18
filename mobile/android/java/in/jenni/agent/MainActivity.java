package in.jenni.agent;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(JenniNativePlugin.class);
        dropBrokenExtras(getIntent());
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) Handoff.acceptIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        dropBrokenExtras(intent);
        super.onNewIntent(intent);
        if (Handoff.acceptIntent(this, intent)) JenniNativePlugin.ping();
    }

    @Override
    public void onResume() {
        super.onResume();
        JenniNativePlugin.ping();
    }

    /** Junk extras from another app would crash whoever reads them first; drop them. */
    private static void dropBrokenExtras(Intent intent) {
        if (intent == null) return;
        try {
            intent.hasExtra("in.jenni.agent.PROBE");
        } catch (RuntimeException broken) {
            intent.replaceExtras((Bundle) null);
        }
    }
}
