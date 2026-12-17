package in.jenni.agent;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Quick Settings tile "Jenni बोलो": pull down the shade, tap, speak. */
public class JenniTile extends TileService {

    @Override
    public void onStartListening() {
        Tile t = getQsTile();
        if (t == null) return;
        t.setState(BubbleService.isRunning() ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        t.setLabel(getString(R.string.jenni_tile_label));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) t.setSubtitle(getString(R.string.jenni_tile_sub));
        t.updateTile();
    }

    @Override
    @SuppressLint("StartActivityAndCollapseDeprecated")
    @SuppressWarnings("deprecation")
    public void onClick() {
        if (Build.VERSION.SDK_INT >= 34) {
            PendingIntent pi = Handoff.openPending(this, "voice", 31);
            startActivityAndCollapse(pi);
        } else {
            startActivityAndCollapse(Handoff.openIntent(this, "voice", null));
        }
    }
}
