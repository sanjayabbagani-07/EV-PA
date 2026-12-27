import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..', '..');
const ELEVEN = require('../../elevenlabs.js');

test('ElevenLabs: defaults to owner voice oyjIr5XAhIyRjfNq6spl and multilingual v2 without exposing API key', () => {
  const status = ELEVEN.elevenLabsStatus({});
  assert.equal(status.configured, false);
  assert.equal(status.provider, 'elevenlabs');
  assert.equal(status.voiceId, 'oyjIr5XAhIyRjfNq6spl');
  assert.equal(status.modelId, 'eleven_multilingual_v2');
  assert.equal(status.multilingual, true);

  const secretKey = 'sk_eleven_test_fake_do_not_expose_123456';
  const configured = ELEVEN.elevenLabsStatus({ ELEVENLABS_API_KEY: secretKey });
  assert.equal(configured.configured, true);
  assert.ok(!JSON.stringify(configured).includes(secretKey));
});

test('ElevenLabs: fails honestly with 503 when ELEVENLABS_API_KEY is missing', async () => {
  await assert.rejects(
    () => ELEVEN.synthesizeElevenLabs({ text: 'Hello Boss', env: {} }),
    (err) => err.statusCode === 503 && err.code === 'ELEVENLABS_NOT_CONFIGURED'
  );
});

test('ElevenLabs: synthesizes English, Telugu, and mixed Telugu-English audio via owner voice ID', async () => {
  const fakeMp3 = Buffer.alloc(512, 0x49);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(fakeMp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
  };
  const samples = [
    'Opening YouTube now.',
    'యూట్యూబ్ ఓపెన్ చేస్తున్నాను.',
    'Boss, మీ screen పై settings open చేశాను.',
  ];
  for (const sample of samples) {
    const out = await ELEVEN.synthesizeElevenLabs({
      text: sample,
      env: { ELEVENLABS_API_KEY: 'sk_test_fake_key_9999999' },
      fetchImpl,
    });
    assert.equal(out.voiceId, 'oyjIr5XAhIyRjfNq6spl');
    assert.equal(out.modelId, 'eleven_multilingual_v2');
    assert.equal(out.contentType, 'audio/mpeg');
    assert.equal(out.audio.length, 512);
  }
  assert.equal(calls.length, 3);
  assert.match(calls[0].url, /\/text-to-speech\/oyjIr5XAhIyRjfNq6spl\?/);
  assert.equal(calls[0].init.headers['xi-api-key'], 'sk_test_fake_key_9999999');
  assert.equal(calls[1].body.model_id, 'eleven_multilingual_v2');
});

test('ElevenLabs: rejects empty text and redacts API key on upstream failure', async () => {
  await assert.rejects(
    () => ELEVEN.synthesizeElevenLabs({ text: '   ', env: { ELEVENLABS_API_KEY: 'sk_test_fake_1' } }),
    (err) => err.statusCode === 400 && err.code === 'INVALID_TTS_TEXT'
  );
  const key = 'sk_test_secret_echo_999999';
  const fetchImpl = async () => new Response(JSON.stringify({ detail: { message: `bad key ${key}` } }), { status: 401 });
  await assert.rejects(
    () => ELEVEN.synthesizeElevenLabs({ text: 'Test', env: { ELEVENLABS_API_KEY: key }, fetchImpl }),
    (err) => err.statusCode === 502 && err.code === 'ELEVENLABS_AUTH_FAILED' && !err.message.includes(key)
  );
});

test('Overhaul static checks: onboarding, ElevenLabs player, verification statuses, single agent routing, and zero extra Android permissions', () => {
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.equal((manifest.match(/<uses-permission /g) || []).length, 6);

  const player = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/ElevenLabsPlayer.java'), 'utf8');
  assert.match(player, /oyjIr5XAhIyRjfNq6spl/);
  assert.match(player, /ready\.isPlaying\(\)/);
  assert.doesNotMatch(player, /ELEVENLABS_API_KEY|xi-api-key/);

  const exec = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/AndroidCommandExecutor.java'), 'utf8');
  for (const s of ['VERIFIED', 'PARTIAL', 'FAILED', 'BLOCKED', 'UNVERIFIED']) {
    assert.match(exec, new RegExp(`"${s}"`));
  }

  const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
  for (const id of ['ev-onb-mic-status', 'ev-onb-speech-status', 'ev-onb-a11y-status', 'ev-onb-notif-status', 'ev-onb-mic-btn', 'ev-onb-a11y-btn', 'ev-onb-notif-btn', 'ev-onb-refresh-btn', 'ev-open-onboarding']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }

  const script = fs.readFileSync(path.join(root, 'frontend/script.js'), 'utf8');
  assert.match(script, /setTtsSessionToken/);
  assert.match(script, /speakWithElevenLabsWeb/);
  assert.match(script, /ev-native-permissions-updated/);
  assert.match(script, /pendingNativeVoiceCommand \|\|/);
  assert.equal(fs.existsSync(path.join(root, 'frontend/kalki-effects.css')), false);
});
