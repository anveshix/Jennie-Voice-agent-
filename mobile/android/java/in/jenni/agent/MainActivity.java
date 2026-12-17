package in.jenni.agent;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(JenniNativePlugin.class);
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) Handoff.acceptIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (Handoff.acceptIntent(this, intent)) JenniNativePlugin.ping();
    }

    @Override
    public void onResume() {
        super.onResume();
        JenniNativePlugin.ping();
    }
}
