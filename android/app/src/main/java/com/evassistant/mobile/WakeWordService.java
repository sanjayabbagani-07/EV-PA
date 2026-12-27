package com.evassistant.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Explicitly enabled, user-visible microphone foreground service; never started at boot.
 * Supports foreground wake listening ("Hey EV" / Telugu), push-to-talk fallback,
 * AudioFocus management, TTS barge-in cancellation, and runtime permission handling.
 */
public final class WakeWordService extends Service {
    public static final String ACTION_COMMAND = "com.evassistant.mobile.WAKE_COMMAND";
    public static final String ACTION_VOICE_STATE = "com.evassistant.mobile.VOICE_STATE";
    public static final String EXTRA_COMMAND = "command";
    public static final String EXTRA_STATE_JSON = "stateJson";
    public static final String ACTION_STOP = "com.evassistant.mobile.STOP_WAKE";
    public static final String ACTION_PUSH_TO_TALK = "com.evassistant.mobile.PUSH_TO_TALK";
    public static final String ACTION_CANCEL_SPEECH = "com.evassistant.mobile.CANCEL_SPEECH";
    public static final String ACTION_SPEAK_TEXT = "com.evassistant.mobile.SPEAK_TEXT";
    public static final String ACTION_SET_LANGUAGE = "com.evassistant.mobile.SET_LANGUAGE";
    public static final String ACTION_SET_SENSITIVITY = "com.evassistant.mobile.SET_SENSITIVITY";
    public static final String ACTION_ENROLL_OWNER_VOICE = "com.evassistant.mobile.ENROLL_OWNER_VOICE";
    public static final String ACTION_CLEAR_OWNER_VOICE = "com.evassistant.mobile.CLEAR_OWNER_VOICE";
    public static final String ACTION_OWNER_VOICE_STATUS = "com.evassistant.mobile.OWNER_VOICE_STATUS";
    public static final String EXTRA_LANGUAGE = "language";
    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_SENSITIVITY = "sensitivity";
    public static final String EXTRA_ATTRIBUTION_JSON = "attributionJson";
    public static final String EXTRA_PROFILE_JSON = "profileJson";
    public static final String EXTRA_AUTH_TOKEN = "authToken";
    private volatile String ttsSessionToken = "";
    private volatile String activeSpeechSource = "android_tts";
    private static final String CHANNEL = "ev_wake_word";
    private static final int NOTIFICATION_ID = 812;
    private static final long RESTART_DELAY_MS = 65L;
    private static final long RETRY_DELAY_MS = 350L;
    private static final long MAX_RETRY_DELAY_MS = 5_000L;
    private static final long DUPLICATE_CALLBACK_WINDOW_MS = 650L;
    private static final long PARTIAL_WAKE_DEBOUNCE_MS = 450L;
    private static volatile boolean running;

    public static boolean isRunning() { return running; }
    private static final String ACK_EN = "Yes Boss";
    private static final String ACK_TE = "చెప్పండి Boss";
    private static final Pattern WAKE = Pattern.compile(
            "^(?:hey\\s+(?:ev|e\\s+v)|హే\\s+(?:ఈవీ|ఇవి)|హలో\\s+(?:ఈవీ|ఇవి)|హాయ్\\s+(?:ఈవీ|ఇవి))\\b[,:;.!?\\s]*(.*)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern STOP = Pattern.compile(
            "^(?:stop\\s+ev|cancel\\s+speech|aapu|ఆపు|ఆపండి)\\b.*$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private enum Mode { WAKE, COMMAND }
    private final Handler handler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean hasAudioFocus;
    private OwnerVoiceProfile ownerVoiceProfile;
    private Mode mode = Mode.WAKE;
    private String languageTag = "en-IN";
    private boolean listening;
    private boolean speaking;
    private boolean stopping;
    private boolean permissionRevoked;
    private boolean ttsReady;
    private boolean ttsTriedGoogleEngine;
    private boolean enrollingVoice;
    private boolean sessionPushToTalk;
    private long ttsStartedAtMs;
    private long ttsEndedAtMs;
    private String pendingSpeech;
    private volatile String finalUtteranceId;
    private boolean pendingStopAfterSpeech;
    private boolean restartAfterSpeech;
    private int consecutiveErrors;
    private Runnable pendingPartialWake;
    private long session;
    private long handledSession = -1L;
    private String lastCallbackText = "";
    private long lastCallbackAt;
    private long lastWakeAtMs;
    private long lastWakeToCommandMs = -1L;
    private long lastRmsEmitAtMs;
    private float currentRmsDb = -60.0f;
    private float ambientRmsDb = -12.0f;
    private float sessionPeakRmsDb = -60.0f;
    private float lastAsrConfidence = -1.0f;
    private final Runnable startRunnable = this::startRecognition;
    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            cancelSpeech();
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);
        ownerVoiceProfile = new OwnerVoiceProfile(this);
        languageTag = VoiceClarity.getLanguage(this);
        createChannel();
        if (!hasRecordAudioPermission()) {
            permissionRevoked = true;
            emitVoiceState("permission_revoked");
            stopping = true;
            stopSelf();
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIFICATION_ID, notification());
            }
        } catch (SecurityException error) {
            permissionRevoked = true;
            emitVoiceState("permission_revoked");
            stopping = true;
            stopSelf();
            return;
        }
        running = true;
        initLocalTts(null);
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            emitVoiceState("recognizer_unavailable");
            return;
        }
        if (Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this))
            recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(this);
        else recognizer = SpeechRecognizer.createSpeechRecognizer(this);
        recognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onResults(Bundle results) { handle(results); }
            @Override public void onPartialResults(Bundle results) { handlePartial(results); }
            @Override public void onError(int error) {
                listening = false;
                cancelPendingPartialWake();
                if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS || !hasRecordAudioPermission()) {
                    permissionRevoked = true;
                    emitVoiceState("permission_revoked");
                    stopping = true;
                    stopSelf();
                    return;
                }
                // Normal silence in continuous wake listening should restart promptly without backoff.
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    consecutiveErrors = 0;
                    scheduleRestart(RESTART_DELAY_MS);
                    return;
                }
                consecutiveErrors = Math.min(consecutiveErrors + 1, 5);
                if (consecutiveErrors >= 2 || error == SpeechRecognizer.ERROR_AUDIO
                        || error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_SERVER
                        || error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_TOO_MANY_REQUESTS) {
                    emitVoiceState("wake_error");
                }
                long delay = Math.min(MAX_RETRY_DELAY_MS, RETRY_DELAY_MS * (1L << Math.min(consecutiveErrors - 1, 4)));
                scheduleRestart(delay);
            }
            @Override public void onEndOfSpeech() { listening = false; scheduleRestart(RESTART_DELAY_MS); }
            @Override public void onReadyForSpeech(Bundle b) {
                consecutiveErrors = 0;
                emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
            }
            @Override public void onBeginningOfSpeech() {
                // Barge-in: stop TTS immediately when user starts speaking, while avoiding initial TTS self-echo.
                if (speaking && !isWithinEchoGraceWindow()) cancelSpeech();
            }
            @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEvent(int t, Bundle b) { }
            @Override public void onRmsChanged(float r) {
                currentRmsDb = r;
                if (!speaking) {
                    if (r > sessionPeakRmsDb) sessionPeakRmsDb = r;
                    // Slowly adapt ambient background noise floor (TV/music/room hum) in wake mode.
                    if (mode == Mode.WAKE && r < ambientRmsDb + 4.0f) {
                        ambientRmsDb = ambientRmsDb * 0.92f + r * 0.08f;
                    }
                }
                long now = SystemClock.elapsedRealtime();
                if (now - lastRmsEmitAtMs >= 160L) {
                    lastRmsEmitAtMs = now;
                    emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
                }
            }
        });
        scheduleRestart(0L);
    }

    private boolean hasRecordAudioPermission() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void initLocalTts(String enginePackage) {
        try {
            TextToSpeech.OnInitListener listener = status -> {
                ttsReady = status == TextToSpeech.SUCCESS;
                if (ttsReady && tts != null) {
                    try {
                        tts.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build());
                    } catch (RuntimeException ignored) { }
                    applyTtsLanguage();
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String utteranceId) {
                            handler.post(() -> {
                                speaking = true;
                                emitVoiceState("speaking");
                            });
                        }
                        @Override public void onDone(String utteranceId) {
                            handler.post(() -> onUtteranceFinished(utteranceId, false));
                        }
                        @Override public void onError(String utteranceId) {
                            handler.post(() -> onUtteranceFinished(utteranceId, true));
                        }
                    });
                    if (pendingSpeech != null) {
                        String next = pendingSpeech;
                        pendingSpeech = null;
                        speak(next);
                    }
                } else if (!ttsTriedGoogleEngine && !"com.google.android.tts".equals(enginePackage)) {
                    ttsTriedGoogleEngine = true;
                    try { if (tts != null) tts.shutdown(); } catch (RuntimeException ignored) { }
                    tts = null;
                    initLocalTts("com.google.android.tts");
                } else {
                    pendingSpeech = null;
                    emitVoiceState("tts_error");
                }
            };
            tts = (enginePackage == null)
                    ? new TextToSpeech(this, listener)
                    : new TextToSpeech(this, listener, enginePackage);
        } catch (RuntimeException ignored) {
            tts = null;
            ttsReady = false;
            pendingSpeech = null;
            emitVoiceState("tts_error");
        }
    }

    private boolean isMediaVolumeMuted() {
        try {
            return audioManager != null && audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) == 0;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private void applyTtsLanguage() {
        applyTtsLanguage(null);
    }

    private void applyTtsLanguage(String sampleText) {
        if (!ttsReady || tts == null) return;
        VoiceClarity.applyVoiceSettings(this, tts, languageTag, sampleText);
        int res = VoiceClarity.getLastLanguageStatus();
        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
            emitVoiceState("tts_lang_missing");
        }
    }

    private Intent speechIntent() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageTag);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, languageTag);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 850L);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 650L);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 250L);
        if (Build.VERSION.SDK_INT >= 31) i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
        return i;
    }

    private void scheduleRestart(long delayMs) {
        if (stopping || recognizer == null) return;
        handler.removeCallbacks(startRunnable);
        handler.postDelayed(startRunnable, delayMs);
    }

    private void startRecognition() {
        if (stopping || enrollingVoice || recognizer == null || listening) return;
        if (!hasRecordAudioPermission()) {
            permissionRevoked = true;
            emitVoiceState("permission_revoked");
            stopping = true;
            stopSelf();
            return;
        }
        try {
            session++;
            handledSession = -1L;
            lastCallbackText = "";
            sessionPeakRmsDb = -60.0f;
            lastAsrConfidence = -1.0f;
            listening = true;
            recognizer.startListening(speechIntent());
        } catch (Exception ignored) {
            listening = false;
            scheduleRestart(RETRY_DELAY_MS);
        }
    }

    private String text(Bundle b) {
        if (b != null) {
            float[] scores = b.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES);
            if (scores != null && scores.length > 0 && scores[0] >= 0f) {
                lastAsrConfidence = scores[0];
            }
        }
        ArrayList<String> list = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0).trim();
    }

    private boolean isWithinEchoGraceWindow() {
        return speaking && ttsStartedAtMs > 0 && SystemClock.elapsedRealtime() - ttsStartedAtMs < 650L;
    }

    private boolean isWithinEchoSuppressionWindow() {
        return speaking || (ttsEndedAtMs > 0 && SystemClock.elapsedRealtime() - ttsEndedAtMs < 320L);
    }

    private void handlePartial(Bundle b) {
        String value = text(b);
        if (value.isEmpty()) return;
        if (isStop(value) && (speaking || mode == Mode.COMMAND)) {
            handledSession = session;
            if (speaking) cancelSpeech();
            else stopWithSpeech();
            return;
        }
        if (mode != Mode.WAKE || handledSession == session) return;
        if (isWithinEchoSuppressionWindow()) return;
        if (ownerVoiceProfile != null && !ownerVoiceProfile.passesWakeNoiseGate(sessionPeakRmsDb, ambientRmsDb, lastAsrConfidence)) return;
        Matcher m = WAKE.matcher(value);
        if (m.matches()) {
            String trailing = m.group(1) == null ? "" : m.group(1).trim();
            if (!trailing.isEmpty()) {
                // Inline command in progress: wait for final onResults so the command is not truncated.
                cancelPendingPartialWake();
                return;
            }
            final long wakeSession = session;
            cancelPendingPartialWake();
            pendingPartialWake = () -> {
                if (stopping || mode != Mode.WAKE || handledSession == wakeSession || session != wakeSession) return;
                handledSession = wakeSession;
                listening = false;
                try { recognizer.cancel(); } catch (Exception ignored) { }
                onWake("");
            };
            handler.postDelayed(pendingPartialWake, PARTIAL_WAKE_DEBOUNCE_MS);
        }
    }

    private void cancelPendingPartialWake() {
        if (pendingPartialWake != null) {
            handler.removeCallbacks(pendingPartialWake);
            pendingPartialWake = null;
        }
    }

    private void handle(Bundle b) {
        listening = false;
        consecutiveErrors = 0;
        cancelPendingPartialWake();
        if (handledSession == session) { scheduleRestart(RESTART_DELAY_MS); return; }
        String value = text(b);
        long now = SystemClock.elapsedRealtime();
        if (value.equalsIgnoreCase(lastCallbackText) && now - lastCallbackAt < DUPLICATE_CALLBACK_WINDOW_MS) {
            scheduleRestart(RESTART_DELAY_MS);
            return;
        }
        lastCallbackText = value;
        lastCallbackAt = now;
        handledSession = session;
        if (mode == Mode.WAKE) {
            if (speaking && isStop(value)) { cancelSpeech(); scheduleRestart(RESTART_DELAY_MS); return; }
            if (isWithinEchoSuppressionWindow()) { scheduleRestart(RESTART_DELAY_MS); return; }
            if (ownerVoiceProfile != null && !ownerVoiceProfile.passesWakeNoiseGate(sessionPeakRmsDb, ambientRmsDb, lastAsrConfidence)) {
                scheduleRestart(RESTART_DELAY_MS);
                return;
            }
            Matcher m = WAKE.matcher(value);
            if (m.matches()) onWake(m.group(1) == null ? "" : m.group(1).trim());
        } else {
            mode = Mode.WAKE;
            if (!value.isEmpty()) {
                if (isStop(value)) stopWithSpeech();
                else emit(value);
            }
        }
        scheduleRestart(RESTART_DELAY_MS);
    }

    private void onWake(String command) {
        lastWakeAtMs = SystemClock.elapsedRealtime();
        speak("te-IN".equals(languageTag) ? ACK_TE : ACK_EN);
        mode = Mode.WAKE;
        if (command != null && !command.isEmpty()) {
            if (isStop(command)) stopWithSpeech();
            else emit(command);
        } else {
            mode = Mode.COMMAND;
            restartAfterSpeech = speaking || (ttsReady && tts != null);
            emitVoiceState("listening_command");
            if (!restartAfterSpeech) scheduleRestart(RESTART_DELAY_MS);
        }
    }

    private boolean isStop(String value) { return STOP.matcher(value.trim()).matches(); }

    private void emit(String command) {
        if (command == null || command.trim().isEmpty()) return;
        if (lastWakeAtMs > 0) {
            lastWakeToCommandMs = Math.max(0L, SystemClock.elapsedRealtime() - lastWakeAtMs);
            lastWakeAtMs = 0L;
        }
        OwnerVoiceProfile.Attribution attribution = ownerVoiceProfile != null
                ? ownerVoiceProfile.evaluate(sessionPeakRmsDb, ambientRmsDb, lastAsrConfidence, sessionPushToTalk, null)
                : new OwnerVoiceProfile.Attribution(OwnerVoiceProfile.SPEAKER_UNCERTAIN, 0.5, 0.5, ambientRmsDb, false, OwnerVoiceProfile.SENSITIVITY_BALANCED, true);
        sessionPushToTalk = false;
        mode = Mode.WAKE;
        emitVoiceState("command_captured");
        Intent broadcast = new Intent(ACTION_COMMAND)
                .setPackage(getPackageName())
                .putExtra(EXTRA_COMMAND, command.trim())
                .putExtra(EXTRA_ATTRIBUTION_JSON, attribution.toJson().toString());
        sendBroadcast(broadcast);
    }

    private void requestAudioFocus() {
        if (audioManager == null || hasAudioFocus) return;
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
        focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(attrs)
                .setOnAudioFocusChangeListener(focusListener)
                .build();
        int res = audioManager.requestAudioFocus(focusRequest);
        hasAudioFocus = res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonAudioFocus() {
        if (audioManager != null && focusRequest != null && hasAudioFocus) {
            audioManager.abandonAudioFocusRequest(focusRequest);
            hasAudioFocus = false;
        }
    }

    private void speak(String value) {
        String cleaned = VoiceClarity.cleanForSpeech(value);
        if (cleaned.isEmpty()) return;
        if (isMediaVolumeMuted()) {
            emitVoiceState("tts_muted");
        }
        if (ElevenLabsPlayer.canAttempt(ttsSessionToken)) {
            ttsStartedAtMs = SystemClock.elapsedRealtime();
            ElevenLabsPlayer.speak(this, cleaned, ttsSessionToken, new ElevenLabsPlayer.Listener() {
                @Override public void onPlaybackStarted() {
                    handler.post(() -> {
                        activeSpeechSource = "elevenlabs";
                        speaking = true;
                        ttsStartedAtMs = SystemClock.elapsedRealtime();
                        emitVoiceState("speaking");
                    });
                }
                @Override public void onPlaybackCompleted() {
                    handler.post(() -> {
                        speaking = false;
                        ttsEndedAtMs = SystemClock.elapsedRealtime();
                        if (pendingStopAfterSpeech) {
                            pendingStopAfterSpeech = false;
                            stopping = true;
                            emitVoiceState("stopped");
                            stopSelf();
                            return;
                        }
                        emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
                        if (restartAfterSpeech) {
                            restartAfterSpeech = false;
                            scheduleRestart(RESTART_DELAY_MS);
                        }
                    });
                }
                @Override public void onFallbackNeeded(String code, String message) {
                    handler.post(() -> {
                        activeSpeechSource = "android_tts_fallback";
                        speakWithLocalTts(cleaned);
                    });
                }
            });
            return;
        }
        activeSpeechSource = "android_tts";
        speakWithLocalTts(cleaned);
    }

    private void speakWithLocalTts(String cleaned) {
        if (!ttsReady || tts == null) { pendingSpeech = cleaned; return; }
        applyTtsLanguage(cleaned);
        requestAudioFocus();
        // Chunk by sentence boundaries for crisp barge-in cancellation.
        String[] chunks = cleaned.split("(?<=[.!?।])\\s+");
        java.util.ArrayList<String> nonEmpty = new java.util.ArrayList<>();
        for (String raw : chunks) {
            String chunk = raw.trim();
            if (!chunk.isEmpty()) nonEmpty.add(chunk);
        }
        if (nonEmpty.isEmpty()) return;
        String batch = "ev-wake-" + SystemClock.elapsedRealtime() + "-";
        finalUtteranceId = batch + (nonEmpty.size() - 1);
        ttsStartedAtMs = SystemClock.elapsedRealtime();
        speaking = true;
        boolean anyQueued = false;
        for (int i = 0; i < nonEmpty.size(); i++) {
            int queueMode = i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
            int res = tts.speak(nonEmpty.get(i), queueMode, null, batch + i);
            if (res == TextToSpeech.SUCCESS) {
                anyQueued = true;
                if (i < nonEmpty.size() - 1) {
                    tts.playSilentUtterance(140L, TextToSpeech.QUEUE_ADD, batch + "p" + i);
                }
            }
        }
        if (!anyQueued) {
            // Retry once with universal Locale.US if the active locale/voice rejected speech output.
            tts.setLanguage(Locale.US);
            int retryRes = tts.speak(cleaned, TextToSpeech.QUEUE_FLUSH, null, batch + "retry");
            if (retryRes != TextToSpeech.SUCCESS) {
                finalUtteranceId = null;
                speaking = false;
                abandonAudioFocus();
                emitVoiceState("tts_error");
            } else {
                finalUtteranceId = batch + "retry";
            }
        }
    }

    private void onUtteranceFinished(String utteranceId, boolean isError) {
        if (!isError && finalUtteranceId != null && !finalUtteranceId.equals(utteranceId)) {
            return;
        }
        finalUtteranceId = null;
        speaking = false;
        ttsEndedAtMs = SystemClock.elapsedRealtime();
        abandonAudioFocus();
        if (pendingStopAfterSpeech) {
            pendingStopAfterSpeech = false;
            stopping = true;
            emitVoiceState("stopped");
            stopSelf();
            return;
        }
        emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
        if (restartAfterSpeech) {
            restartAfterSpeech = false;
            scheduleRestart(RESTART_DELAY_MS);
        }
    }

    private void cancelSpeech() {
        ElevenLabsPlayer.stop();
        pendingSpeech = null;
        finalUtteranceId = null;
        pendingStopAfterSpeech = false;
        restartAfterSpeech = false;
        speaking = false;
        ttsEndedAtMs = SystemClock.elapsedRealtime();
        if (tts != null) tts.stop();
        abandonAudioFocus();
        emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
    }

    private void stopWithSpeech() {
        cancelSpeech();
        cancelPendingPartialWake();
        stopping = true;
        if (recognizer != null) { try { recognizer.cancel(); } catch (Exception ignored) { } }
        handler.removeCallbacks(startRunnable);
        if (ttsReady && tts != null) {
            pendingStopAfterSpeech = true;
            speak("te-IN".equals(languageTag) ? "ఆపుతున్నాను Boss" : "Stopping EV");
            handler.postDelayed(() -> {
                if (pendingStopAfterSpeech) {
                    pendingStopAfterSpeech = false;
                    emitVoiceState("stopped");
                    stopSelf();
                }
            }, 2_200L);
        } else {
            emitVoiceState("stopped");
            stopSelf();
        }
    }

    private void emitVoiceState(String state) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("state", state);
            payload.put("language", languageTag);
            payload.put("listening", listening);
            payload.put("speaking", speaking);
            payload.put("ttsProvider", activeSpeechSource);
            payload.put("hasAudioFocus", hasAudioFocus || ElevenLabsPlayer.isPlaying());
            payload.put("rmsDb", currentRmsDb);
            payload.put("ambientRmsDb", ambientRmsDb);
            if (ownerVoiceProfile != null) {
                payload.put("ownerVoiceEnrolled", ownerVoiceProfile.isEnrolled());
                payload.put("sensitivity", ownerVoiceProfile.getSensitivity());
            }
            if (lastWakeToCommandMs >= 0) payload.put("lastWakeToCommandMs", lastWakeToCommandMs);
            EVAccessibilityService.updateVoiceOverlayState(state);
            sendBroadcast(new Intent(ACTION_VOICE_STATE).setPackage(getPackageName()).putExtra(EXTRA_STATE_JSON, payload.toString()));
        } catch (Exception ignored) { }
    }

    private Notification notification() {
        Intent stop = new Intent(this, WakeWordService.class).setAction(ACTION_STOP);
        PendingIntent pi = PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ev_notification)
                .setContentTitle("EV wake word active")
                .setLargeIcon(BitmapFactory.decodeResource(getResources(), R.drawable.ev_logo))
                .setContentText("Listening in foreground · say “Hey EV” (" + languageTag + ")")
                .setOngoing(true).setCategory(Notification.CATEGORY_SERVICE)
                .addAction(new Notification.Action.Builder(null, "Stop EV", pi).build()).build();
    }

    private void createChannel() {
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE))
                .createNotificationChannel(new NotificationChannel(CHANNEL, "EV microphone", NotificationManager.IMPORTANCE_LOW));
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopping = true;
            handler.removeCallbacksAndMessages(null);
            cancelSpeech();
            emitVoiceState("stopped");
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_CANCEL_SPEECH.equals(action)) {
            cancelSpeech();
            return START_STICKY;
        }
        if (ACTION_SPEAK_TEXT.equals(action)) {
            String nextToken = intent.getStringExtra(EXTRA_AUTH_TOKEN);
            if (nextToken != null) ttsSessionToken = nextToken.trim();
            String nextText = intent.getStringExtra(EXTRA_TEXT);
            if (nextText != null && !nextText.trim().isEmpty()) {
                speak(nextText.trim());
            }
            return START_STICKY;
        }
        if (!hasRecordAudioPermission()) {
            permissionRevoked = true;
            emitVoiceState("permission_revoked");
            stopping = true;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_SET_LANGUAGE.equals(action)) {
            String nextLang = intent.getStringExtra(EXTRA_LANGUAGE);
            if (VoiceClarity.isSupportedLanguage(nextLang)) {
                languageTag = nextLang;
                VoiceClarity.setLanguage(this, nextLang);
                applyTtsLanguage();
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTIFICATION_ID, notification());
                listening = false;
                if (recognizer != null) {
                    try { recognizer.cancel(); } catch (Exception ignored) { }
                }
                emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
                scheduleRestart(50L);
            }
            return START_STICKY;
        }
        if (ACTION_SET_SENSITIVITY.equals(action)) {
            if (ownerVoiceProfile != null) {
                ownerVoiceProfile.setSensitivity(intent.getStringExtra(EXTRA_SENSITIVITY));
                broadcastOwnerVoiceStatus(ownerVoiceProfile.statusJson());
                emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
            }
            return START_STICKY;
        }
        if (ACTION_CLEAR_OWNER_VOICE.equals(action)) {
            if (ownerVoiceProfile != null) {
                ownerVoiceProfile.clear();
                broadcastOwnerVoiceStatus(ownerVoiceProfile.statusJson());
                emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
            }
            return START_STICKY;
        }
        if (ACTION_ENROLL_OWNER_VOICE.equals(action)) {
            startOwnerVoiceEnrollment();
            return START_STICKY;
        }
        if (ACTION_PUSH_TO_TALK.equals(action)) {
            String nextLang = intent.getStringExtra(EXTRA_LANGUAGE);
            if (VoiceClarity.isSupportedLanguage(nextLang)) {
                languageTag = nextLang;
                VoiceClarity.setLanguage(this, nextLang);
                applyTtsLanguage();
            }
            cancelSpeech();
            if (recognizer == null) {
                emitVoiceState("recognizer_unavailable");
                return START_STICKY;
            }
            sessionPushToTalk = true;
            mode = Mode.COMMAND;
            lastWakeAtMs = SystemClock.elapsedRealtime();
            listening = false;
            try { recognizer.cancel(); } catch (Exception ignored) { }
            scheduleRestart(50L);
            return START_STICKY;
        }
        return START_STICKY;
    }

    private void startOwnerVoiceEnrollment() {
        if (enrollingVoice || ownerVoiceProfile == null) return;
        enrollingVoice = true;
        cancelSpeech();
        listening = false;
        if (recognizer != null) {
            try { recognizer.cancel(); } catch (Exception ignored) { }
        }
        emitVoiceState("enrolling_owner_voice");
        new Thread(() -> {
            JSONObject res = ownerVoiceProfile.enrollSampleBlocking();
            handler.post(() -> {
                enrollingVoice = false;
                broadcastOwnerVoiceStatus(res);
                emitVoiceState(mode == Mode.COMMAND ? "listening_command" : "listening_wake");
                scheduleRestart(150L);
            });
        }, "ev-voice-enroll").start();
    }

    private void broadcastOwnerVoiceStatus(JSONObject payload) {
        if (payload == null) return;
        sendBroadcast(new Intent(ACTION_OWNER_VOICE_STATUS)
                .setPackage(getPackageName())
                .putExtra(EXTRA_PROFILE_JSON, payload.toString()));
    }

    @Override public void onDestroy() {
        running = false;
        stopping = true;
        ttsSessionToken = "";
        ElevenLabsPlayer.stop();
        handler.removeCallbacksAndMessages(null);
        abandonAudioFocus();
        if (recognizer != null) { try { recognizer.cancel(); } catch (Exception ignored) { } recognizer.destroy(); }
        if (tts != null) { tts.stop(); tts.shutdown(); }
        if (!permissionRevoked) emitVoiceState("stopped");
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
