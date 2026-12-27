package com.evassistant.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Shared text-to-speech clarity, accent selection, and text normalization helper.
 * Used by both MainActivity (direct speech without mic permission) and WakeWordService
 * (foreground voice mode with barge-in and echo suppression).
 */
final class VoiceClarity {
    private static final String PREFS = "ev_voice_prefs";
    private static final String KEY_LANGUAGE = "language";
    private static final String KEY_VOICE_NAME = "voice_name";
    private static final String KEY_RATE = "speech_rate";
    private static final String KEY_PITCH = "speech_pitch";

    static final String DEFAULT_LANGUAGE = "en-IN";
    static final float DEFAULT_RATE = 0.95f;
    static final float DEFAULT_PITCH = 1.0f;

    private static final Pattern TELUGU_SCRIPT = Pattern.compile("[\\u0C00-\\u0C7F]");
    private static final Pattern CODE_BLOCK = Pattern.compile("```[\\s\\S]*?```");
    private static final Pattern INLINE_CODE = Pattern.compile("`([^`]+)`");
    private static final Pattern MD_LINK = Pattern.compile("\\[([^\\]]+)]\\([^)]+\\)");
    private static final Pattern RAW_URL = Pattern.compile("https?://\\S+", Pattern.CASE_INSENSITIVE);
    private static final Pattern MD_DECOR = Pattern.compile("[*_~#>]+");
    private static final Pattern LIST_BULLET = Pattern.compile("(?m)^\\s*(?:[-*+•]|\\d+[.)])\\s+");
    private static final Pattern EMOJI_SYMBOLS = Pattern.compile("[\\x{1F300}-\\x{1FAFF}\\x{2600}-\\x{27BF}\\x{FE0F}]+");
    private static final Pattern EV_WORD = Pattern.compile("\\bEV\\b");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");

    private VoiceClarity() { }

    static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String getLanguage(Context context) {
        String value = prefs(context).getString(KEY_LANGUAGE, DEFAULT_LANGUAGE);
        return isSupportedLanguage(value) ? value : DEFAULT_LANGUAGE;
    }

    static void setLanguage(Context context, String lang) {
        if (!isSupportedLanguage(lang)) return;
        prefs(context).edit().putString(KEY_LANGUAGE, lang).apply();
    }

    static boolean isSupportedLanguage(String lang) {
        return "en-IN".equals(lang) || "te-IN".equals(lang) || "hi-IN".equals(lang) || "en-US".equals(lang);
    }

    static String getVoiceName(Context context) {
        return prefs(context).getString(KEY_VOICE_NAME, "");
    }

    static void setVoiceName(Context context, String voiceName) {
        prefs(context).edit().putString(KEY_VOICE_NAME, voiceName == null ? "" : voiceName.trim()).apply();
    }

    static float getRate(Context context) {
        return clamp(prefs(context).getFloat(KEY_RATE, DEFAULT_RATE), 0.75f, 1.35f);
    }

    static void setRate(Context context, float rate) {
        if (Float.isNaN(rate) || Float.isInfinite(rate)) return;
        prefs(context).edit().putFloat(KEY_RATE, clamp(rate, 0.75f, 1.35f)).apply();
    }

    static float getPitch(Context context) {
        return clamp(prefs(context).getFloat(KEY_PITCH, DEFAULT_PITCH), 0.80f, 1.20f);
    }

    static void setPitch(Context context, float pitch) {
        if (Float.isNaN(pitch) || Float.isInfinite(pitch)) return;
        prefs(context).edit().putFloat(KEY_PITCH, clamp(pitch, 0.80f, 1.20f)).apply();
    }

    static float clamp(float value, float min, float max) {
        return Math.max(min, Math.min(max, value));
    }

    static boolean containsTelugu(String text) {
        return text != null && TELUGU_SCRIPT.matcher(text).find();
    }

    static Locale localeForTag(String tag) {
        if ("te-IN".equals(tag)) return new Locale("te", "IN");
        if ("hi-IN".equals(tag)) return new Locale("hi", "IN");
        if ("en-US".equals(tag)) return Locale.US;
        return new Locale("en", "IN");
    }

    /**
     * Removes markdown symbols, raw URLs, code fences, bullets, and emojis so
     * TextToSpeech reads replies naturally and clearly.
     */
    static String cleanForSpeech(String raw) {
        if (raw == null) return "";
        String s = CODE_BLOCK.matcher(raw).replaceAll(" code block omitted. ");
        s = MD_LINK.matcher(s).replaceAll("$1");
        s = INLINE_CODE.matcher(s).replaceAll("$1");
        s = RAW_URL.matcher(s).replaceAll(" link ");
        s = LIST_BULLET.matcher(s).replaceAll("");
        s = s.replace("—", ", ").replace("–", ", ").replace("--", ", ").replace(";", ". ");
        s = MD_DECOR.matcher(s).replaceAll(" ");
        s = EMOJI_SYMBOLS.matcher(s).replaceAll(" ");
        s = EV_WORD.matcher(s).replaceAll("E V");
        s = WHITESPACE.matcher(s).replaceAll(" ").trim();
        if (s.length() > 1600) s = s.substring(0, 1600);
        return s;
    }

    private static volatile int lastLanguageStatus = TextToSpeech.LANG_AVAILABLE;

    /** Returns the language availability status from the most recent applyVoiceSettings call. */
    static int getLastLanguageStatus() {
        return lastLanguageStatus;
    }

    /** Applies the best matching clean voice, speech rate, and pitch safely. */
    static void applyVoiceSettings(Context context, TextToSpeech tts, String languageTag, String sampleText) {
        applyVoiceSettingsChecked(context, tts, languageTag, sampleText);
    }

    /**
     * Applies voice settings and returns the language availability result for the requested locale
     * (TextToSpeech.LANG_AVAILABLE / LANG_COUNTRY_AVAILABLE / LANG_MISSING_DATA / LANG_NOT_SUPPORTED).
     */
    static int applyVoiceSettingsChecked(Context context, TextToSpeech tts, String languageTag, String sampleText) {
        if (tts == null) {
            lastLanguageStatus = TextToSpeech.LANG_MISSING_DATA;
            return lastLanguageStatus;
        }
        int requestedStatus = TextToSpeech.LANG_AVAILABLE;
        try {
            Locale preferred = containsTelugu(sampleText)
                    ? new Locale("te", "IN")
                    : localeForTag(languageTag != null ? languageTag : getLanguage(context));
            String savedVoice = getVoiceName(context);
            Voice chosen = selectBestVoice(tts, preferred, containsTelugu(sampleText) ? "" : savedVoice);
            if (chosen != null) {
                int voiceRes = tts.setVoice(chosen);
                requestedStatus = voiceRes == TextToSpeech.ERROR ? TextToSpeech.LANG_MISSING_DATA : TextToSpeech.LANG_AVAILABLE;
            } else {
                requestedStatus = tts.setLanguage(preferred);
                if (requestedStatus == TextToSpeech.LANG_MISSING_DATA || requestedStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
                    int fallbackRes = tts.setLanguage(new Locale("en", "IN"));
                    if (fallbackRes == TextToSpeech.LANG_MISSING_DATA || fallbackRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                        tts.setLanguage(Locale.US);
                    }
                }
            }
            tts.setSpeechRate(getRate(context));
            tts.setPitch(getPitch(context));
        } catch (RuntimeException ignored) {
            lastLanguageStatus = TextToSpeech.LANG_NOT_SUPPORTED;
            return lastLanguageStatus;
        }
        lastLanguageStatus = requestedStatus;
        return requestedStatus;
    }

    static Voice selectBestVoice(TextToSpeech tts, Locale preferred, String savedVoiceName) {
        Set<Voice> voices;
        try {
            voices = tts.getVoices();
        } catch (RuntimeException ignored) {
            return null;
        }
        if (voices == null || voices.isEmpty()) return null;

        String targetLang = preferred.getLanguage().toLowerCase(Locale.ROOT);
        String targetCountry = preferred.getCountry().toLowerCase(Locale.ROOT);

        if (savedVoiceName != null && !savedVoiceName.isEmpty() && !"auto".equalsIgnoreCase(savedVoiceName)) {
            for (Voice v : voices) {
                if (v != null && savedVoiceName.equals(v.getName()) && v.getLocale() != null
                        && v.getLocale().getLanguage().toLowerCase(Locale.ROOT).equals(targetLang)
                        && !isVoiceNotInstalled(v)) {
                    return v;
                }
            }
        }

        Voice best = null;
        int bestScore = Integer.MIN_VALUE;
        for (Voice v : voices) {
            if (v == null || v.getLocale() == null) continue;
            if (isVoiceNotInstalled(v)) continue;
            String vLang = v.getLocale().getLanguage().toLowerCase(Locale.ROOT);
            if (!vLang.equals(targetLang)) continue;
            String vCountry = v.getLocale().getCountry().toLowerCase(Locale.ROOT);
            String name = v.getName() == null ? "" : v.getName().toLowerCase(Locale.ROOT);
            int score = 0;
            if (!targetCountry.isEmpty() && vCountry.equals(targetCountry)) score += 120;
            else if ("in".equals(vCountry)) score += 60;

            if (!v.isNetworkConnectionRequired()) score += 80;
            else score -= 40;
            score += Math.min(400, Math.max(0, v.getQuality())) / 10;
            if (v.getLatency() <= Voice.LATENCY_LOW) score += 20;

            // Favor clear neural/studio/natural Google voices and penalize robotic engines.
            if (name.contains("neural") || name.contains("natural") || name.contains("wavenet")
                    || name.contains("studio") || name.contains("enhanced")) score += 45;
            if (name.contains("x-")) score += 15; // Google TTS high-quality voice IDs (e.g. en-in-x-ene-local)
            if (name.contains("local")) score += 20;
            if (name.contains("espeak") || name.contains("pico") || name.contains("compact")
                    || name.contains("legacy")) score -= 120;

            if (score > bestScore) {
                bestScore = score;
                best = v;
            }
        }
        return best;
    }

    static boolean isVoiceNotInstalled(Voice voice) {
        if (voice == null) return true;
        try {
            Set<String> features = voice.getFeatures();
            return features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED);
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    static String listAvailableVoicesJson(TextToSpeech tts) {
        JSONArray arr = new JSONArray();
        if (tts == null) return arr.toString();
        try {
            Set<Voice> raw = tts.getVoices();
            if (raw == null) return arr.toString();
            ArrayList<Voice> list = new ArrayList<>();
            for (Voice v : raw) {
                if (v == null || v.getLocale() == null) continue;
                String lang = v.getLocale().getLanguage().toLowerCase(Locale.ROOT);
                if ("en".equals(lang) || "te".equals(lang) || "hi".equals(lang)) {
                    list.add(v);
                }
            }
            Collections.sort(list, Comparator.comparing(v -> v.getLocale().toLanguageTag() + ":" + v.getName()));
            int count = 0;
            for (Voice v : list) {
                if (count++ >= 40) break;
                JSONObject o = new JSONObject();
                o.put("name", v.getName());
                o.put("locale", v.getLocale().toLanguageTag());
                o.put("quality", v.getQuality());
                o.put("networkRequired", v.isNetworkConnectionRequired());
                arr.put(o);
            }
        } catch (Exception ignored) { }
        return arr.toString();
    }

    static String preferencesJson(Context context) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("language", getLanguage(context));
            obj.put("voiceName", getVoiceName(context));
            obj.put("rate", Math.round(getRate(context) * 100.0f) / 100.0f);
            obj.put("pitch", Math.round(getPitch(context) * 100.0f) / 100.0f);
        } catch (Exception ignored) { }
        return obj.toString();
    }
}
