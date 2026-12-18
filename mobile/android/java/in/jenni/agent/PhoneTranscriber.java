package in.jenni.agent;

import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Turns the already-checked recording into words, so the words that act are
 * the words whose voice was checked (Android 13+, EXTRA_AUDIO_SOURCE).
 *
 * Fail-closed: some speech services ignore the given audio and open the mic
 * themselves. Jenni watches the phone's active recordings while the service
 * works; if a new recording starts, the words could be from anyone, so they
 * are thrown away and phone control says this phone can't do the voice lock.
 */
@android.annotation.TargetApi(33)   // only used on Android 13+ (PhoneStore.voiceLockSupported)
final class PhoneTranscriber {
    interface Done {
        void words(String text);
        void failed(Reason why);
    }

    enum Reason { OWN_MIC, NOTHING, NETWORK, BUSY, ERROR, UNSUPPORTED }

    private static final long TIMEOUT_MS = 12_000;

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private AudioManager.AudioRecordingCallback watch;
    private volatile boolean micSeen;
    private int baseline;
    private boolean finished;
    private ParcelFileDescriptor readEnd;

    PhoneTranscriber(Context ctx) {
        this.ctx = ctx;
    }

    void run(short[] pcm, String lang, Done done) {
        if (android.os.Build.VERSION.SDK_INT < 33 || !SpeechRecognizer.isRecognitionAvailable(ctx)) {
            done.failed(Reason.UNSUPPORTED);
            return;
        }
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        ParcelFileDescriptor[] pipe;
        try {
            pipe = ParcelFileDescriptor.createPipe();
            recognizer = SpeechRecognizer.createSpeechRecognizer(ctx);
        } catch (Exception e) {
            done.failed(Reason.ERROR);
            return;
        }
        baseline = am == null ? 0 : am.getActiveRecordingConfigurations().size();
        if (am != null) {
            watch = new AudioManager.AudioRecordingCallback() {
                @Override
                public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) {
                    if (configs != null && configs.size() > baseline) micSeen = true;
                }
            };
            am.registerAudioRecordingCallback(watch, main);
        }
        recognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle params) { }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float rmsdB) { }
            @Override public void onBufferReceived(byte[] buffer) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onPartialResults(Bundle partialResults) { }
            @Override public void onEvent(int eventType, Bundle params) { }

            @Override
            public void onResults(Bundle results) {
                ArrayList<String> list = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                String t = list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0).trim();
                finish(done, t.isEmpty() ? null : t, Reason.NOTHING);
            }

            @Override
            public void onError(int error) {
                Reason r;
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) r = Reason.NOTHING;
                else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT
                        || error == SpeechRecognizer.ERROR_SERVER) r = Reason.NETWORK;
                else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) r = Reason.BUSY;
                else r = Reason.ERROR;
                finish(done, null, r);
            }
        });
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName());
        i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0]);
        i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1);
        i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT);
        i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, VoicePrint.RATE);
        try {
            recognizer.startListening(i);
        } catch (Exception e) {
            closeQuietly(pipe[0]);
            closeQuietly(pipe[1]);
            finish(done, null, Reason.ERROR);
            return;
        }
        readEnd = pipe[0];
        final ParcelFileDescriptor writeEnd = pipe[1];
        new Thread(() -> {
            try (OutputStream os = new FileOutputStream(writeEnd.getFileDescriptor())) {
                byte[] b = new byte[pcm.length * 2];
                for (int k = 0; k < pcm.length; k++) {
                    b[2 * k] = (byte) (pcm[k] & 0xff);
                    b[2 * k + 1] = (byte) ((pcm[k] >> 8) & 0xff);
                }
                os.write(b);
                os.flush();
            } catch (Exception ignored) {
                // the recognizer stopped reading; its own callback reports why
            } finally {
                closeQuietly(writeEnd);      // end of audio; the read end closes in cancel()
            }
        }, "jenni-voice-pipe").start();
        main.postDelayed(() -> finish(done, null, Reason.ERROR), TIMEOUT_MS);
    }

    private void finish(Done done, String words, Reason otherwise) {
        if (finished) return;
        finished = true;
        main.removeCallbacksAndMessages(null);
        boolean ownMic = micSeen;
        cancel();
        if (ownMic) {
            PhoneStore.markRecognizerNeedsOwnMic(ctx);
            done.failed(Reason.OWN_MIC);
        } else if (words != null) {
            done.words(words);
        } else {
            done.failed(otherwise);
        }
    }

    void cancel() {
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        if (am != null && watch != null) {
            try { am.unregisterAudioRecordingCallback(watch); } catch (Exception ignored) { /* gone */ }
        }
        watch = null;
        closeQuietly(readEnd);
        readEnd = null;
        if (recognizer != null) {
            try { recognizer.cancel(); } catch (Exception ignored) { /* stopped */ }
            try { recognizer.destroy(); } catch (Exception ignored) { /* gone */ }
            recognizer = null;
        }
    }

    private static void closeQuietly(ParcelFileDescriptor p) {
        try { if (p != null) p.close(); } catch (Exception ignored) { /* closed */ }
    }
}
