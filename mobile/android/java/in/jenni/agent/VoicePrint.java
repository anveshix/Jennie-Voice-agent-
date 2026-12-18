package in.jenni.agent;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Owner-voice check (आवाज़ पहचान) that runs only on the phone. Pure Java, no
 * network, no model download; tested in mobile/android/test.
 *
 * How it works: from 16 kHz speech it keeps the voiced frames, then measures
 * the shape of the voice (12 MFCCs: their average and spread) and its pitch.
 * Enrolment stores the average and spread of 5 owner sentences. A new
 * sentence passes only if it sits close to that, inside a limit set from the
 * owner's own sentences.
 *
 * Honest limits: this is a simple voice match, not bank-grade. It turns away
 * most other people, above all a different age or gender, but a close
 * family voice can sometimes pass, a cold or a noisy room can make the owner
 * fail, and a good recording of the owner can fool it. That is why phone
 * control also needs an unlocked phone and a finger tap on the bubble.
 */
public final class VoicePrint {
    public static final int RATE = 16_000;
    static final int FRAME = 400;            // 25 ms
    static final int HOP = 160;              // 10 ms
    static final int NFFT = 512;
    static final int MELS = 26;
    static final int CEPS = 12;
    static final int DIM = CEPS * 2 + 2;     // MFCC mean, MFCC spread, log-pitch mean, log-pitch spread
    public static final int MIN_VOICED_FRAMES = 60;   // about 0.6 s of voice
    public static final int ENROL_COUNT = 5;

    /** Per-dimension floors for the spread, so a lucky consistent enrolment is not over-strict. */
    private static final double FLOOR_MEAN = 0.35, FLOOR_SPREAD = 0.2, FLOOR_PITCH = 0.06, FLOOR_PITCH_SD = 0.05;
    static final double MIN_LIMIT = 1.5, MAX_LIMIT = 3.0, LIMIT_GAIN = 1.5;
    /** Pitch may move about a quarter from the owner's usual (excited, tired) but not more. */
    static final double MAX_PITCH_Z = 4.0;

    private VoicePrint() { }

    /** The stored owner voice: average, spread and the pass limit. */
    public static final class Template {
        public final double[] mean;
        public final double[] spread;
        public final double limit;
        public Template(double[] mean, double[] spread, double limit) {
            this.mean = mean; this.spread = spread; this.limit = limit;
        }

        public String serialize() {
            StringBuilder b = new StringBuilder("v1;").append(fmt(limit)).append(';');
            for (int i = 0; i < DIM; i++) b.append(fmt(mean[i])).append(i + 1 < DIM ? ',' : ';');
            for (int i = 0; i < DIM; i++) b.append(fmt(spread[i])).append(i + 1 < DIM ? ',' : "");
            return b.toString();
        }

        public static Template parse(String s) {
            try {
                if (s == null || !s.startsWith("v1;")) return null;
                String[] p = s.split(";");
                double limit = Double.parseDouble(p[1]);
                String[] m = p[2].split(","), sd = p[3].split(",");
                if (m.length != DIM || sd.length != DIM) return null;
                double[] mean = new double[DIM], spread = new double[DIM];
                for (int i = 0; i < DIM; i++) {
                    mean[i] = Double.parseDouble(m[i]);
                    spread[i] = Double.parseDouble(sd[i]);
                    if (!(spread[i] > 0) || Double.isNaN(mean[i])) return null;
                }
                if (!(limit > 0)) return null;
                return new Template(mean, spread, limit);
            } catch (RuntimeException e) {
                return null;
            }
        }

        private static String fmt(double d) { return String.format(Locale.ROOT, "%.5f", d); }
    }

    /** Result of one check. */
    public static final class Check {
        public final boolean passed;
        public final boolean tooShort;
        public final double distance;
        Check(boolean passed, boolean tooShort, double distance) {
            this.passed = passed; this.tooShort = tooShort; this.distance = distance;
        }
    }

    /** Features of one sentence, or null if there is too little voice in it. */
    public static double[] features(short[] pcm) {
        if (pcm == null || pcm.length < FRAME * 4) return null;
        double[] x = new double[pcm.length];
        double prev = 0;
        for (int i = 0; i < pcm.length; i++) {           // pre-emphasis
            double s = pcm[i] / 32768.0;
            x[i] = s - 0.97 * prev;
            prev = s;
        }
        int frames = 1 + (pcm.length - FRAME) / HOP;
        double[] energyDb = new double[frames];
        double maxDb = -200;
        for (int f = 0; f < frames; f++) {
            double e = 1e-12;
            int o = f * HOP;
            for (int i = 0; i < FRAME; i++) { double v = pcm[o + i] / 32768.0; e += v * v; }
            energyDb[f] = 10 * Math.log10(e / FRAME);
            maxDb = Math.max(maxDb, energyDb[f]);
        }
        double gate = Math.max(maxDb - 30, -55);          // voiced = within 30 dB of the loudest, above room hiss

        double[] window = new double[FRAME];
        for (int i = 0; i < FRAME; i++) window[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (FRAME - 1));
        double[][] mel = melBank();
        double[] re = new double[NFFT], im = new double[NFFT];
        List<double[]> ceps = new ArrayList<>();
        List<Double> pitches = new ArrayList<>();
        for (int f = 0; f < frames; f++) {
            if (energyDb[f] < gate) continue;
            int o = f * HOP;
            java.util.Arrays.fill(re, 0);
            java.util.Arrays.fill(im, 0);
            for (int i = 0; i < FRAME; i++) re[i] = x[o + i] * window[i];
            fft(re, im);
            double[] logMel = new double[MELS];
            for (int m = 0; m < MELS; m++) {
                double s = 1e-10;
                for (int k = 0; k <= NFFT / 2; k++) {
                    double w = mel[m][k];
                    if (w > 0) s += w * (re[k] * re[k] + im[k] * im[k]);
                }
                logMel[m] = Math.log(s);
            }
            double[] c = new double[CEPS];
            for (int k = 1; k <= CEPS; k++) {             // DCT-II, c0 (loudness) left out
                double s = 0;
                for (int m = 0; m < MELS; m++) s += logMel[m] * Math.cos(Math.PI * k * (m + 0.5) / MELS);
                c[k - 1] = s * Math.sqrt(2.0 / MELS);
            }
            ceps.add(c);
            double f0 = pitch(pcm, o + FRAME / 2);
            if (f0 > 0) pitches.add(Math.log(f0));
        }
        if (ceps.size() < MIN_VOICED_FRAMES) return null;

        double[] out = new double[DIM];
        int n = ceps.size();
        for (int k = 0; k < CEPS; k++) {
            double s = 0, s2 = 0;
            for (double[] c : ceps) { s += c[k]; s2 += c[k] * c[k]; }
            double mu = s / n;
            out[k] = mu;
            out[CEPS + k] = Math.sqrt(Math.max(0, s2 / n - mu * mu));
        }
        if (pitches.size() >= 10) {
            java.util.Collections.sort(pitches);
            int lo = pitches.size() / 10, hi = pitches.size() - lo;   // drop octave slips at both ends
            double s = 0, s2 = 0;
            for (int i = lo; i < hi; i++) { s += pitches.get(i); s2 += pitches.get(i) * pitches.get(i); }
            int m = hi - lo;
            out[2 * CEPS] = s / m;
            out[2 * CEPS + 1] = Math.sqrt(Math.max(0, s2 / m - (s / m) * (s / m)));
        } else {
            return null;                                  // no clear pitch: not speech we can check
        }
        return out;
    }

    /** Build the owner template from enrolment sentences. Needs ENROL_COUNT good ones. */
    public static Template enrol(List<double[]> samples) {
        if (samples == null || samples.size() < ENROL_COUNT) return null;
        int n = samples.size();
        double[] mean = new double[DIM], spread = new double[DIM];
        for (double[] s : samples) for (int i = 0; i < DIM; i++) mean[i] += s[i] / n;
        for (double[] s : samples) for (int i = 0; i < DIM; i++) spread[i] += (s[i] - mean[i]) * (s[i] - mean[i]) / (n - 1);
        for (int i = 0; i < DIM; i++) spread[i] = Math.max(Math.sqrt(spread[i]), floor(i));

        // limit: how far the owner's own sentences sit from the rest (leave one out)
        double worst = 0;
        for (int j = 0; j < n; j++) {
            double[] m = new double[DIM];
            for (int k = 0; k < n; k++) if (k != j) for (int i = 0; i < DIM; i++) m[i] += samples.get(k)[i] / (n - 1);
            worst = Math.max(worst, distance(samples.get(j), m, spread));
        }
        double limit = Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, worst * LIMIT_GAIN));
        return new Template(mean, spread, limit);
    }

    public static Check verify(Template t, short[] pcm) {
        double[] f = features(pcm);
        if (f == null) return new Check(false, true, Double.POSITIVE_INFINITY);
        return verify(t, f);
    }

    public static Check verify(Template t, double[] f) {
        if (t == null || f == null) return new Check(false, f == null, Double.POSITIVE_INFINITY);
        double d = distance(f, t.mean, t.spread);
        return new Check(d <= t.limit && pitchZ(f, t) <= MAX_PITCH_Z, false, d);
    }

    /** Root-mean-square of standardised differences of the voice shape (pitch is checked apart). */
    static double distance(double[] f, double[] mean, double[] spread) {
        double s = 0;
        int w = 0;
        for (int i = 0; i < DIM; i++) {
            if (i == 2 * CEPS || i == 0 || i == CEPS) continue;   // pitch apart; c1 follows the words and the room more than the voice
            double z = (f[i] - mean[i]) / spread[i];
            s += z * z;
            w++;
        }
        return Math.sqrt(s / w);
    }

    /** How many spreads the pitch is from the owner's usual pitch. */
    static double pitchZ(double[] f, Template t) {
        return Math.abs(f[2 * CEPS] - t.mean[2 * CEPS]) / t.spread[2 * CEPS];
    }

    private static double floor(int i) {
        if (i < CEPS) return FLOOR_MEAN;
        if (i < 2 * CEPS) return FLOOR_SPREAD;
        return i == 2 * CEPS ? FLOOR_PITCH : FLOOR_PITCH_SD;
    }

    /**
     * Pitch over 40 ms, 70–400 Hz; 0 if unvoiced. Low-pass, centre-clip, then
     * normalised autocorrelation, taking the shortest strong lag so the voice
     * is not read an octave low.
     */
    static double pitch(short[] pcm, int centre) {
        int half = 320;
        int start = centre - half, end = centre + half;
        if (start < 0 || end > pcm.length) return 0;
        int n = end - start;
        double[] y = new double[n];
        double a = Math.exp(-2 * Math.PI * 900.0 / RATE), l1 = 0, l2 = 0, peak = 0;
        for (int i = 0; i < n; i++) {
            l1 = (1 - a) * pcm[start + i] + a * l1;
            l2 = (1 - a) * l1 + a * l2;
            y[i] = l2;
            peak = Math.max(peak, Math.abs(l2));
        }
        if (peak <= 0) return 0;
        double clip = 0.3 * peak;
        for (int i = 0; i < n; i++) y[i] = y[i] > clip ? y[i] - clip : (y[i] < -clip ? y[i] + clip : 0);
        int minLag = RATE / 400, maxLag = RATE / 70;
        double[] r = new double[maxLag + 2];
        double best = 0;
        for (int lag = minLag; lag <= maxLag + 1; lag++) {
            double xy = 0, xx = 0, yy = 0;
            for (int i = 0; i + lag < n; i++) {
                xy += y[i] * y[i + lag]; xx += y[i] * y[i]; yy += y[i + lag] * y[i + lag];
            }
            r[lag] = xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
            if (lag <= maxLag) best = Math.max(best, r[lag]);
        }
        if (best < 0.5) return 0;
        for (int lag = minLag + 1; lag <= maxLag; lag++) {
            if (r[lag] >= 0.85 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) return (double) RATE / lag;
        }
        return 0;
    }

    private static double[][] melBank() {
        double lo = hzToMel(80), hi = hzToMel(7600);
        double[] pts = new double[MELS + 2];
        for (int i = 0; i < pts.length; i++) pts[i] = melToHz(lo + (hi - lo) * i / (MELS + 1)) * NFFT / RATE;
        double[][] bank = new double[MELS][NFFT / 2 + 1];
        for (int m = 0; m < MELS; m++) {
            double a = pts[m], b = pts[m + 1], c = pts[m + 2];
            for (int k = 0; k <= NFFT / 2; k++) {
                if (k > a && k <= b) bank[m][k] = (k - a) / (b - a);
                else if (k > b && k < c) bank[m][k] = (c - k) / (c - b);
            }
        }
        return bank;
    }

    private static double hzToMel(double hz) { return 2595 * Math.log10(1 + hz / 700); }
    private static double melToHz(double mel) { return 700 * (Math.pow(10, mel / 2595) - 1); }

    /** In-place radix-2 FFT. */
    static void fft(double[] re, double[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = -2 * Math.PI / len;
            double wr = Math.cos(ang), wi = Math.sin(ang);
            for (int i = 0; i < n; i += len) {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = i + k + len / 2;
                    double xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    double t = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = t;
                }
            }
        }
    }
}
