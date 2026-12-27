'use strict';

// Server-side ElevenLabs TTS client.
// Credentials stay strictly on the backend (ELEVENLABS_API_KEY env var).
// Default voice supplied by the EV owner: https://elevenlabs.io/voices/oyjIr5XAhIyRjfNq6spl

const DEFAULT_VOICE_ID = 'oyjIr5XAhIyRjfNq6spl';
const DEFAULT_MODEL_ID = 'eleven_multilingual_v2';
const DEFAULT_OUTPUT_FORMAT = 'mp3_44100_128';
const MAX_TTS_CHARS = 1600;
const VOICE_ID_RE = /^[A-Za-z0-9]{10,40}$/;

function cleanTextForTts(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' link ')
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, '')
    .replace(/—|–|--/g, ', ')
    .replace(/;/g, '. ')
    .replace(/[*_~#>]+/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]+/gu, ' ')
    .replace(/\bEV\b/g, 'E V')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TTS_CHARS);
}

function resolveVoiceId(env = process.env, requestedVoiceId = '') {
  const candidate = String(requestedVoiceId || env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID).trim();
  return VOICE_ID_RE.test(candidate) ? candidate : DEFAULT_VOICE_ID;
}

function resolveModelId(env = process.env) {
  const model = String(env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID).trim();
  return model && model.length <= 80 ? model : DEFAULT_MODEL_ID;
}

function elevenLabsStatus(env = process.env) {
  const apiKey = String(env.ELEVENLABS_API_KEY || '').trim();
  return {
    configured: Boolean(apiKey),
    provider: 'elevenlabs',
    voiceId: resolveVoiceId(env),
    modelId: resolveModelId(env),
    multilingual: true,
    languages: ['en', 'te', 'hi', 'en-IN', 'te-IN'],
  };
}

function makeError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function synthesizeElevenLabs({
  text,
  voiceId = '',
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20_000,
} = {}) {
  const apiKey = String(env.ELEVENLABS_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  if (!apiKey) {
    throw makeError(503, 'ELEVENLABS_NOT_CONFIGURED', 'ElevenLabs TTS is not configured on the backend. Set ELEVENLABS_API_KEY on Render.');
  }
  if (typeof text !== 'string' || !text.trim()) {
    throw makeError(400, 'INVALID_TTS_TEXT', 'Provide non-empty text to speak.');
  }
  const cleaned = cleanTextForTts(text);
  if (!cleaned) {
    throw makeError(400, 'INVALID_TTS_TEXT', 'Text contains no speakable content.');
  }
  const chosenVoiceId = resolveVoiceId(env, voiceId);
  const modelId = resolveModelId(env);
  const outputFormat = String(env.ELEVENLABS_OUTPUT_FORMAT || DEFAULT_OUTPUT_FORMAT).trim() || DEFAULT_OUTPUT_FORMAT;
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(chosenVoiceId)}?output_format=${encodeURIComponent(outputFormat)}`;

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'audio/mpeg',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify({
        text: cleaned,
        model_id: modelId,
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.78,
          style: 0.15,
          use_speaker_boost: true,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (networkErr) {
    if (networkErr && networkErr.name === 'TimeoutError') {
      throw makeError(504, 'ELEVENLABS_TIMEOUT', 'ElevenLabs took too long to generate audio.');
    }
    throw makeError(502, 'ELEVENLABS_NETWORK_ERROR', 'Could not reach ElevenLabs TTS service.');
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    let detail = '';
    try {
      const parsed = JSON.parse(errText);
      detail = String(parsed?.detail?.message || parsed?.detail || parsed?.message || '').slice(0, 160);
    } catch {
      detail = errText.slice(0, 120);
    }
    // Redact any accidental key echo.
    detail = detail.replace(apiKey, '[redacted]');
    console.error('[ElevenLabs error]', response.status, detail || 'request failed');

    if (response.status === 401 || response.status === 403) {
      throw makeError(502, 'ELEVENLABS_AUTH_FAILED', 'ElevenLabs API key was rejected or lacks text-to-speech permission.');
    }
    if (response.status === 404) {
      throw makeError(502, 'ELEVENLABS_VOICE_NOT_FOUND', `ElevenLabs voice "${chosenVoiceId}" was not found or is not accessible with this API key.`);
    }
    if (response.status === 429) {
      throw makeError(429, 'ELEVENLABS_RATE_LIMITED', 'ElevenLabs quota or rate limit was reached. Try again later.');
    }
    throw makeError(502, 'ELEVENLABS_UPSTREAM_ERROR', 'ElevenLabs could not generate speech right now.');
  }

  const contentType = String(response.headers?.get?.('content-type') || 'audio/mpeg').toLowerCase();
  const arrayBuffer = await response.arrayBuffer();
  const audio = Buffer.from(arrayBuffer);
  if (!audio.length) {
    throw makeError(502, 'ELEVENLABS_EMPTY_AUDIO', 'ElevenLabs returned empty audio.');
  }

  return {
    audio,
    contentType: contentType.includes('audio/') ? contentType.split(';')[0] : 'audio/mpeg',
    voiceId: chosenVoiceId,
    modelId,
    charCount: cleaned.length,
  };
}

module.exports = {
  DEFAULT_VOICE_ID,
  DEFAULT_MODEL_ID,
  MAX_TTS_CHARS,
  cleanTextForTts,
  resolveVoiceId,
  resolveModelId,
  elevenLabsStatus,
  synthesizeElevenLabs,
};
