package in.jenni.agent;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;

/**
 * Records one sentence from the mic for phone control (16 kHz mono), in
 * Jenni's own process, so the same audio can be checked for the owner's voice
 * and then turned into words. Stops after a short pause, after 8 s, or after
 * 4 s with no speech. The audio stays in memory and is dropped afterwards.
 */
final class VoiceCapture {
    interface Listener {
        void level(float zeroToOne);
        /** pcm is null if nothing was said or the mic could not open. */
        void done(short[] pcm, boolean micFailed);
    }

    private static final int RATE = VoicePrint.RATE;
    private static final int CHUNK = 160;                 // 10 ms
    private static final int MAX_MS = 8000, NO_SPEECH_MS = 4000, END_PAUSE_MS = 900, CALIBRATE_MS = 250;

    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean cancelled;
    private Thread thread;

    @SuppressLint("MissingPermission")   // callers check RECORD_AUDIO first
    void start(Listener l) {
        cancelled = false;
        thread = new Thread(() -> {
            AudioRecord rec = null;
            short[] out = null;
            boolean failed = false;
            try {
                int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("mic");
                rec.startRecording();
                short[] buf = new short[RATE * MAX_MS / 1000];
                int n = 0, quietMs = 0, sinceStart = 0;
                double floorDb = -60;
                boolean speaking = false;
                short[] chunk = new short[CHUNK];
                while (!cancelled && n + CHUNK <= buf.length) {
                    int got = rec.read(chunk, 0, CHUNK);
                    if (got <= 0) { failed = true; break; }
                    System.arraycopy(chunk, 0, buf, n, got);
                    n += got;
                    sinceStart += 10;
                    double e = 1e-12;
                    for (int i = 0; i < got; i++) e += (chunk[i] / 32768.0) * (chunk[i] / 32768.0);
                    double db = 10 * Math.log10(e / got);
                    if (sinceStart <= CALIBRATE_MS) floorDb = sinceStart == 10 ? db : Math.max(floorDb, db);
                    boolean loud = db > Math.max(floorDb + 10, -50);
                    final float lvl = (float) Math.max(0, Math.min(1, (db + 60) / 50));
                    main.post(() -> l.level(lvl));
                    if (sinceStart <= CALIBRATE_MS) continue;
                    if (loud) { speaking = true; quietMs = 0; }
                    else if (speaking) quietMs += 10;
                    if (speaking && quietMs >= END_PAUSE_MS) break;
                    if (!speaking && sinceStart >= NO_SPEECH_MS) break;
                }
                if (speaking && !cancelled && !failed) {
                    out = new short[n];
                    System.arraycopy(buf, 0, out, 0, n);
                }
            } catch (Exception e) {
                failed = true;
            } finally {
                if (rec != null) {
                    try { rec.stop(); } catch (Exception ignored) { /* not started */ }
                    rec.release();
                }
            }
            if (cancelled) return;
            final short[] pcm = out;
            final boolean micFailed = failed;
            main.post(() -> { if (!cancelled) l.done(pcm, micFailed); });
        }, "jenni-voice-capture");
        thread.start();
    }

    void cancel() {
        cancelled = true;
    }
}
