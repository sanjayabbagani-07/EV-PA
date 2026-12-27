package com.evassistant.mobile;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Shared server-backed ElevenLabs MP3 audio player for MainActivity and WakeWordService.
 * Uses only the ephemeral owner bearer token over HTTPS to BuildConfig.EV_BACKEND_URL/api/tts;
 * zero ElevenLabs API keys are ever stored in Android.
 * Never reports playback started until MediaPlayer.start() actually begins playing audio.
 */
final class ElevenLabsPlayer {
    interface Listener {
        void onPlaybackStarted();
        void onPlaybackCompleted();
        void onFallbackNeeded(String code, String message);
    }

    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 22_000;
    private static final int MAX_AUDIO_BYTES = 4 * 1024 * 1024;
    private static final String VOICE_ID = "oyjIr5XAhIyRjfNq6spl";

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "ev-elevenlabs-tts");
        t.setDaemon(true);
        return t;
    });
    private static final AtomicLong GENERATION = new AtomicLong(0L);
    private static final Object LOCK = new Object();

    private static HttpURLConnection activeConn;
    private static MediaPlayer activePlayer;
    private static File activeTempFile;
    private static AudioManager activeAudioManager;
    private static AudioFocusRequest activeFocusRequest;
    private static boolean hasFocus;
    private static volatile boolean playing;

    private static final AudioManager.OnAudioFocusChangeListener FOCUS_LISTENER = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            stop();
        }
    };

    private ElevenLabsPlayer() { }

    static boolean isPlaying() {
        return playing;
    }

    static boolean canAttempt(String sessionToken) {
        String backend = BuildConfig.EV_BACKEND_URL;
        return sessionToken != null && !sessionToken.trim().isEmpty()
                && backend != null && backend.toLowerCase(java.util.Locale.ROOT).startsWith("https://");
    }

    static void speak(Context context, String rawText, String sessionToken, Listener listener) {
        String cleaned = VoiceClarity.cleanForSpeech(rawText);
        if (cleaned.isEmpty()) {
            if (listener != null) listener.onFallbackNeeded("EMPTY_TEXT", "Nothing to speak.");
            return;
        }
        if (!canAttempt(sessionToken)) {
            if (listener != null) listener.onFallbackNeeded("TTS_AUTH_REQUIRED", "Sign in with EV owner passphrase for ElevenLabs voice.");
            return;
        }
        final Context appCtx = context.getApplicationContext();
        final String token = sessionToken.trim();
        final long gen = GENERATION.incrementAndGet();
        stopInternal(false);

        EXEC.execute(() -> fetchAndPlay(appCtx, cleaned, token, gen, listener));
    }

    static void stop() {
        GENERATION.incrementAndGet();
        stopInternal(true);
    }

    private static void stopInternal(boolean clearPlaying) {
        HttpURLConnection conn;
        MediaPlayer player;
        File temp;
        synchronized (LOCK) {
            conn = activeConn;
            activeConn = null;
            player = activePlayer;
            activePlayer = null;
            temp = activeTempFile;
            activeTempFile = null;
            if (clearPlaying) playing = false;
        }
        if (conn != null) {
            try { conn.disconnect(); } catch (Exception ignored) { }
        }
        if (player != null) {
            try {
                if (player.isPlaying()) player.stop();
            } catch (Exception ignored) { }
            try { player.reset(); } catch (Exception ignored) { }
            try { player.release(); } catch (Exception ignored) { }
        }
        if (temp != null && temp.exists()) {
            try { temp.delete(); } catch (Exception ignored) { }
        }
        abandonFocus();
    }

    private static void requestFocus(Context context) {
        try {
            if (activeAudioManager == null) {
                activeAudioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            }
            if (activeAudioManager == null || hasFocus) return;
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
            activeFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(FOCUS_LISTENER)
                    .build();
            hasFocus = activeAudioManager.requestAudioFocus(activeFocusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        } catch (RuntimeException ignored) { }
    }

    private static void abandonFocus() {
        try {
            if (activeAudioManager != null && activeFocusRequest != null && hasFocus) {
                activeAudioManager.abandonAudioFocusRequest(activeFocusRequest);
                hasFocus = false;
            }
        } catch (RuntimeException ignored) { }
    }

    private static void postFallback(long gen, Listener listener, String code, String message) {
        if (GENERATION.get() != gen || listener == null) return;
        MAIN.post(() -> {
            if (GENERATION.get() == gen) listener.onFallbackNeeded(code, message);
        });
    }

    private static void fetchAndPlay(Context context, String text, String token, long gen, Listener listener) {
        HttpURLConnection conn = null;
        try {
            String endpoint = BuildConfig.EV_BACKEND_URL.replaceAll("/+$", "") + "/api/tts";
            URL url = new URL(endpoint);
            if (!"https".equalsIgnoreCase(url.getProtocol())) {
                postFallback(gen, listener, "INSECURE_URL", "TTS backend URL must use HTTPS.");
                return;
            }
            conn = (HttpURLConnection) url.openConnection();
            synchronized (LOCK) {
                if (GENERATION.get() != gen) {
                    conn.disconnect();
                    return;
                }
                activeConn = conn;
            }
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setDoOutput(true);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Accept", "audio/mpeg");
            conn.setRequestProperty("Authorization", "Bearer " + token);

            JSONObject payload = new JSONObject();
            payload.put("text", text);
            payload.put("voiceId", VOICE_ID);
            byte[] reqBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(reqBytes);
                os.flush();
            }

            if (GENERATION.get() != gen) return;
            int status = conn.getResponseCode();
            if (status != 200) {
                String code = status == 401 ? "UNAUTHORIZED"
                        : status == 429 ? "ELEVENLABS_RATE_LIMITED"
                        : status == 503 ? "ELEVENLABS_NOT_CONFIGURED"
                        : "ELEVENLABS_HTTP_" + status;
                postFallback(gen, listener, code, "ElevenLabs backend returned HTTP " + status + ".");
                return;
            }

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream is = conn.getInputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) != -1) {
                    if (GENERATION.get() != gen) return;
                    if (out.size() + n > MAX_AUDIO_BYTES) {
                        postFallback(gen, listener, "AUDIO_TOO_LARGE", "Generated speech exceeded size limit.");
                        return;
                    }
                    out.write(buf, 0, n);
                }
            }
            byte[] audioBytes = out.toByteArray();
            if (audioBytes.length < 256) {
                postFallback(gen, listener, "EMPTY_AUDIO", "ElevenLabs returned empty audio.");
                return;
            }

            File tempFile = File.createTempFile("ev_tts_", ".mp3", context.getCacheDir());
            try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                fos.write(audioBytes);
                fos.flush();
            }

            if (GENERATION.get() != gen) {
                tempFile.delete();
                return;
            }

            MAIN.post(() -> startMediaPlayer(context, tempFile, gen, listener));
        } catch (Exception error) {
            postFallback(gen, listener, "ELEVENLABS_NETWORK_ERROR", "Could not play ElevenLabs audio.");
        } finally {
            synchronized (LOCK) {
                if (activeConn == conn) activeConn = null;
            }
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) { }
            }
        }
    }

    private static void startMediaPlayer(Context context, File tempFile, long gen, Listener listener) {
        if (GENERATION.get() != gen) {
            tempFile.delete();
            return;
        }
        MediaPlayer player = null;
        try {
            requestFocus(context);
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
            player.setDataSource(tempFile.getAbsolutePath());
            synchronized (LOCK) {
                activePlayer = player;
                activeTempFile = tempFile;
            }
            final MediaPlayer mp = player;
            mp.setOnPreparedListener(ready -> {
                if (GENERATION.get() != gen) {
                    stopInternal(true);
                    return;
                }
                try {
                    ready.start();
                    boolean started = ready.isPlaying();
                    if (!started) {
                        stopInternal(true);
                        if (listener != null) listener.onFallbackNeeded("PLAYBACK_NOT_STARTED", "Audio player failed to start.");
                        return;
                    }
                    playing = true;
                    if (listener != null) listener.onPlaybackStarted();
                } catch (RuntimeException err) {
                    stopInternal(true);
                    if (listener != null) listener.onFallbackNeeded("PLAYBACK_ERROR", "Audio playback failed.");
                }
            });
            mp.setOnCompletionListener(done -> {
                if (GENERATION.get() != gen) return;
                stopInternal(true);
                if (listener != null) listener.onPlaybackCompleted();
            });
            mp.setOnErrorListener((p, what, extra) -> {
                if (GENERATION.get() != gen) return true;
                stopInternal(true);
                if (listener != null) listener.onFallbackNeeded("MEDIA_PLAYER_ERROR", "Audio playback error (" + what + ").");
                return true;
            });
            mp.prepareAsync();
        } catch (Exception error) {
            stopInternal(true);
            tempFile.delete();
            if (listener != null) listener.onFallbackNeeded("PLAYBACK_INIT_ERROR", "Could not initialize audio player.");
        }
    }
}
