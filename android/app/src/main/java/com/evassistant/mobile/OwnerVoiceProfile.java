package com.evassistant.mobile;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/**
 * Probabilistic on-device owner voice prioritisation profile.
 * Stores only normalized acoustic statistics (no raw audio recordings).
 * Never replaces explicit user authorization or Android security checks for sensitive actions.
 */
final class OwnerVoiceProfile {
    static final String SPEAKER_OWNER = "owner";
    static final String SPEAKER_UNCERTAIN = "uncertain";
    static final String SPEAKER_BACKGROUND = "background_speaker";

    static final String SENSITIVITY_LOW = "low";
    static final String SENSITIVITY_BALANCED = "balanced";
    static final String SENSITIVITY_HIGH = "high";

    private static final String PREFS = "ev_owner_voice_profile";
    private static final String KEY_CENTROID = "centroid";
    private static final String KEY_SAMPLES = "samples";
    private static final String KEY_SENSITIVITY = "sensitivity";
    private static final String KEY_UPDATED_AT = "updated_at";
    private static final String KEY_BASELINE_RMS = "baseline_rms";

    private static final int SAMPLE_RATE = 16_000;
    private static final int FEATURE_DIM = 14;
    private static final float MIN_SPEECH_RMS = 0.012f;

    static final class Attribution {
        final String speaker;
        final double confidence;
        final double asrConfidence;
        final double noiseFloorDb;
        final boolean enrolled;
        final String sensitivity;
        final boolean privilegedAllowed;

        Attribution(String speaker, double confidence, double asrConfidence, double noiseFloorDb,
                    boolean enrolled, String sensitivity, boolean privilegedAllowed) {
            this.speaker = speaker;
            this.confidence = confidence;
            this.asrConfidence = asrConfidence;
            this.noiseFloorDb = noiseFloorDb;
            this.enrolled = enrolled;
            this.sensitivity = sensitivity;
            this.privilegedAllowed = privilegedAllowed;
        }

        JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("speaker", speaker);
                obj.put("confidence", Math.round(confidence * 1000.0) / 1000.0);
                obj.put("asrConfidence", Math.round(asrConfidence * 1000.0) / 1000.0);
                obj.put("noiseFloorDb", Math.round(noiseFloorDb * 10.0) / 10.0);
                obj.put("enrolled", enrolled);
                obj.put("sensitivity", sensitivity);
                obj.put("privilegedAllowed", privilegedAllowed);
                obj.put("probabilisticOnly", true);
            } catch (Exception ignored) { }
            return obj;
        }
    }

    private final Context context;
    private final SharedPreferences prefs;

    OwnerVoiceProfile(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    boolean isEnrolled() {
        return prefs.getInt(KEY_SAMPLES, 0) > 0 && loadCentroid() != null;
    }

    int sampleCount() {
        return prefs.getInt(KEY_SAMPLES, 0);
    }

    String getSensitivity() {
        String raw = prefs.getString(KEY_SENSITIVITY, SENSITIVITY_BALANCED);
        if (SENSITIVITY_LOW.equals(raw) || SENSITIVITY_HIGH.equals(raw)) return raw;
        return SENSITIVITY_BALANCED;
    }

    void setSensitivity(String level) {
        String normalized = SENSITIVITY_BALANCED;
        if (SENSITIVITY_LOW.equalsIgnoreCase(level)) normalized = SENSITIVITY_LOW;
        else if (SENSITIVITY_HIGH.equalsIgnoreCase(level)) normalized = SENSITIVITY_HIGH;
        prefs.edit().putString(KEY_SENSITIVITY, normalized).apply();
    }

    float wakeRmsThresholdDb() {
        String s = getSensitivity();
        if (SENSITIVITY_LOW.equals(s)) return 4.5f;
        if (SENSITIVITY_HIGH.equals(s)) return 1.0f;
        return 2.5f;
    }

    double ownerMatchThreshold() {
        String s = getSensitivity();
        if (SENSITIVITY_LOW.equals(s)) return 0.80;
        if (SENSITIVITY_HIGH.equals(s)) return 0.64;
        return 0.72;
    }

    double backgroundRejectThreshold() {
        String s = getSensitivity();
        if (SENSITIVITY_LOW.equals(s)) return 0.56;
        if (SENSITIVITY_HIGH.equals(s)) return 0.42;
        return 0.48;
    }

    void clear() {
        prefs.edit()
                .remove(KEY_CENTROID)
                .remove(KEY_SAMPLES)
                .remove(KEY_UPDATED_AT)
                .remove(KEY_BASELINE_RMS)
                .apply();
    }

    JSONObject statusJson() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("enrolled", isEnrolled());
            obj.put("samples", sampleCount());
            obj.put("sensitivity", getSensitivity());
            obj.put("aecSupported", AcousticEchoCanceler.isAvailable());
            obj.put("noiseSuppressorSupported", NoiseSuppressor.isAvailable());
            obj.put("updatedAt", prefs.getLong(KEY_UPDATED_AT, 0L));
            obj.put("note", "Speaker recognition prioritises the owner probabilistically and never acts as standalone authentication.");
        } catch (Exception ignored) { }
        return obj;
    }

    /**
     * Captures a short (~1.8 s) foreground voice enrollment sample using hardware AEC + NS
     * when available, updates the normalized owner voiceprint centroid, and discards raw PCM immediately.
     */
    synchronized JSONObject enrollSampleBlocking() {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return enrollmentResult(false, "Microphone permission is required for owner voice enrollment.");
        }
        int minBuf = AudioRecord.getMinBufferSize(
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) {
            return enrollmentResult(false, "Audio recording configuration is unavailable on this device.");
        }
        int captureSamples = SAMPLE_RATE * 18 / 10; // 1.8 seconds
        short[] pcm = new short[captureSamples];
        AudioRecord record = null;
        AcousticEchoCanceler aec = null;
        NoiseSuppressor ns = null;
        try {
            record = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(minBuf * 2, 8192));
            if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                return enrollmentResult(false, "Could not initialize microphone for voice enrollment.");
            }
            int sessionId = record.getAudioSessionId();
            if (AcousticEchoCanceler.isAvailable()) {
                aec = AcousticEchoCanceler.create(sessionId);
                if (aec != null) aec.setEnabled(true);
            }
            if (NoiseSuppressor.isAvailable()) {
                ns = NoiseSuppressor.create(sessionId);
                if (ns != null) ns.setEnabled(true);
            }
            record.startRecording();
            int offset = 0;
            while (offset < captureSamples) {
                int read = record.read(pcm, offset, Math.min(1024, captureSamples - offset));
                if (read <= 0) break;
                offset += read;
            }
            if (offset < SAMPLE_RATE / 2) {
                return enrollmentResult(false, "Enrollment audio was too short. Speak naturally for two seconds.");
            }
            double[] features = extractFeatures(pcm, offset);
            if (features == null) {
                return enrollmentResult(false, "Voice level was too quiet or noisy. Try enrolling in a quieter space.");
            }
            double[] existing = loadCentroid();
            int prevSamples = prefs.getInt(KEY_SAMPLES, 0);
            double[] updated = new double[FEATURE_DIM];
            if (existing != null && prevSamples > 0) {
                double wOld = Math.min(prevSamples, 5);
                for (int i = 0; i < FEATURE_DIM; i++) {
                    updated[i] = (existing[i] * wOld + features[i]) / (wOld + 1.0);
                }
            } else {
                System.arraycopy(features, 0, updated, 0, FEATURE_DIM);
            }
            normalizeL2(updated);
            saveCentroid(updated, prevSamples + 1, features[0]);
            JSONObject ok = enrollmentResult(true, "Owner voice profile updated (" + (prevSamples + 1) + " sample(s)).");
            ok.put("profile", statusJson());
            return ok;
        } catch (SecurityException denied) {
            return enrollmentResult(false, "Microphone permission was revoked during enrollment.");
        } catch (Exception error) {
            return enrollmentResult(false, "Voice enrollment could not complete cleanly.");
        } finally {
            if (ns != null) { try { ns.release(); } catch (Exception ignored) { } }
            if (aec != null) { try { aec.release(); } catch (Exception ignored) { } }
            if (record != null) {
                try { record.stop(); } catch (Exception ignored) { }
                try { record.release(); } catch (Exception ignored) { }
            }
            // Zero out raw PCM buffer immediately so no raw audio persists in memory.
            java.util.Arrays.fill(pcm, (short) 0);
        }
    }

    /**
     * Evaluates probabilistic speaker attribution combining acoustic similarity (when PCM or
     * speech-level profile metrics exist), ASR confidence, and ambient noise floor.
     */
    Attribution evaluate(float peakRmsDb, float ambientRmsDb, float asrConfidence, boolean pushToTalk, short[] optionalPcm) {
        String sensitivity = getSensitivity();
        double cleanAsr = asrConfidence >= 0f ? Math.min(1.0, Math.max(0.0, asrConfidence)) : 0.75;
        double snrDb = peakRmsDb - ambientRmsDb;
        boolean enrolled = isEnrolled();

        if (pushToTalk) {
            // Direct physical tap on push-to-talk indicates intentional owner interaction,
            // though sensitive operations still require explicit confirmation.
            return new Attribution(SPEAKER_OWNER, Math.max(0.82, cleanAsr), cleanAsr, ambientRmsDb, enrolled, sensitivity, true);
        }

        double[] centroid = enrolled ? loadCentroid() : null;
        if (centroid != null && optionalPcm != null && optionalPcm.length >= SAMPLE_RATE / 4) {
            double[] sampleFeatures = extractFeatures(optionalPcm, optionalPcm.length);
            if (sampleFeatures != null) {
                double similarity = cosineSimilarity(centroid, sampleFeatures);
                double score = Math.max(0.0, Math.min(1.0, similarity * 0.75 + cleanAsr * 0.25));
                if (score >= ownerMatchThreshold() && snrDb >= wakeRmsThresholdDb()) {
                    return new Attribution(SPEAKER_OWNER, score, cleanAsr, ambientRmsDb, true, sensitivity, true);
                }
                if (score < backgroundRejectThreshold()) {
                    return new Attribution(SPEAKER_BACKGROUND, score, cleanAsr, ambientRmsDb, true, sensitivity, false);
                }
                return new Attribution(SPEAKER_UNCERTAIN, score, cleanAsr, ambientRmsDb, true, sensitivity, true);
            }
        }

        // Fallback when raw PCM is not exposed by Android's SpeechRecognizer:
        // combine SNR over ambient TV/music floor, baseline vocal energy, and ASR confidence.
        double baselineRms = prefs.getFloat(KEY_BASELINE_RMS, 0.08f);
        double snrScore = Math.max(0.0, Math.min(1.0, (snrDb + 2.0) / 14.0));
        double combined = Math.max(0.0, Math.min(1.0, cleanAsr * 0.65 + snrScore * 0.35));
        if (snrDb < wakeRmsThresholdDb() - 2.0f && cleanAsr < 0.55) {
            return new Attribution(SPEAKER_BACKGROUND, combined, cleanAsr, ambientRmsDb, enrolled, sensitivity, false);
        }
        if (enrolled && baselineRms > 0 && combined >= ownerMatchThreshold() && snrDb >= wakeRmsThresholdDb()) {
            return new Attribution(SPEAKER_OWNER, combined, cleanAsr, ambientRmsDb, true, sensitivity, true);
        }
        return new Attribution(SPEAKER_UNCERTAIN, combined, cleanAsr, ambientRmsDb, enrolled, sensitivity, true);
    }

    /** Rejects low-SNR TV/music/distant chatter before firing false wake-word activations. */
    boolean passesWakeNoiseGate(float peakRmsDb, float ambientRmsDb, float asrConfidence) {
        float snr = peakRmsDb - ambientRmsDb;
        if (asrConfidence >= 0f && asrConfidence < 0.42f && snr < wakeRmsThresholdDb() + 2.0f) {
            return false;
        }
        return snr >= wakeRmsThresholdDb() || peakRmsDb >= 4.0f;
    }

    private static double[] extractFeatures(short[] pcm, int length) {
        if (pcm == null || length < 512) return null;
        double sumSq = 0.0;
        int zcr = 0;
        for (int i = 0; i < length; i++) {
            double v = pcm[i] / 32768.0;
            sumSq += v * v;
            if (i > 0 && ((pcm[i] >= 0) != (pcm[i - 1] >= 0))) zcr++;
        }
        double rms = Math.sqrt(sumSq / length);
        if (rms < MIN_SPEECH_RMS) return null;
        double zcrRate = (double) zcr / length;

        // Compute 12 log-energy bands across 200 Hz..3800 Hz via Goertzel/DFT bins on voiced frames.
        double[] bands = new double[12];
        double[] freqs = {220, 320, 440, 580, 760, 980, 1240, 1560, 1940, 2400, 2950, 3600};
        int frameSize = 256;
        int frames = 0;
        for (int start = 0; start + frameSize <= length; start += frameSize) {
            double frameEnergy = 0.0;
            for (int j = 0; j < frameSize; j++) {
                double s = pcm[start + j] / 32768.0;
                frameEnergy += s * s;
            }
            if (Math.sqrt(frameEnergy / frameSize) < MIN_SPEECH_RMS) continue;
            frames++;
            for (int b = 0; b < freqs.length; b++) {
                double w = 2.0 * Math.PI * freqs[b] / SAMPLE_RATE;
                double cosW = Math.cos(w);
                double coeff = 2.0 * cosW;
                double sPrev = 0.0, sPrev2 = 0.0;
                for (int j = 0; j < frameSize; j++) {
                    double s = (pcm[start + j] / 32768.0) + coeff * sPrev - sPrev2;
                    sPrev2 = sPrev;
                    sPrev = s;
                }
                double power = sPrev2 * sPrev2 + sPrev * sPrev - coeff * sPrev * sPrev2;
                bands[b] += Math.log1p(Math.max(0.0, power));
            }
        }
        if (frames < 3) return null;
        double[] vec = new double[FEATURE_DIM];
        vec[0] = rms;
        vec[1] = zcrRate;
        for (int b = 0; b < 12; b++) vec[b + 2] = bands[b] / frames;
        normalizeL2(vec);
        return vec;
    }

    private static void normalizeL2(double[] v) {
        double norm = 0.0;
        for (double x : v) norm += x * x;
        norm = Math.sqrt(norm);
        if (norm > 1e-9) {
            for (int i = 0; i < v.length; i++) v[i] /= norm;
        }
    }

    private static double cosineSimilarity(double[] a, double[] b) {
        if (a == null || b == null || a.length != b.length) return 0.0;
        double dot = 0.0;
        for (int i = 0; i < a.length; i++) dot += a[i] * b[i];
        return Math.max(0.0, Math.min(1.0, dot));
    }

    private double[] loadCentroid() {
        String raw = prefs.getString(KEY_CENTROID, null);
        if (raw == null || raw.isEmpty()) return null;
        try {
            JSONArray arr = new JSONArray(raw);
            if (arr.length() != FEATURE_DIM) return null;
            double[] out = new double[FEATURE_DIM];
            for (int i = 0; i < FEATURE_DIM; i++) out[i] = arr.getDouble(i);
            return out;
        } catch (Exception ignored) {
            return null;
        }
    }

    private void saveCentroid(double[] vec, int samples, double baselineRms) {
        JSONArray arr = new JSONArray();
        for (double v : vec) {
            try { arr.put(v); } catch (Exception ignored) { }
        }
        prefs.edit()
                .putString(KEY_CENTROID, arr.toString())
                .putInt(KEY_SAMPLES, samples)
                .putFloat(KEY_BASELINE_RMS, (float) baselineRms)
                .putLong(KEY_UPDATED_AT, System.currentTimeMillis())
                .apply();
    }

    private static JSONObject enrollmentResult(boolean ok, String message) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", ok);
            obj.put("message", message);
        } catch (Exception ignored) { }
        return obj;
    }
}
