import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRuntime } from '../index.mjs';
import { evaluate } from '../policy.mjs';
import { clearFastRouterState, matchFastCommand } from '../fast-router.mjs';
import { makeClock } from './helpers.mjs';

const SECRET = 'ev-reliability-reg-secret-'.padEnd(48, 'x');
const PASS = 'correct horse battery';

test('regression DEF-14/16: android.long_press_element denies sensitive targets, tap_point validates 0..1000 and deviceConfirms, status exposes screenCaptureEnabled', async () => {
  const clock = makeClock(Date.parse('2026-12-22T10:00:00Z'));
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({ text: 'unused', functionCalls: [] }),
    logger: { error() {}, warn() {} },
  });

  const longPress = rt.registry.get('android.long_press_element');
  assert.equal(evaluate(longPress, { target: 'Password field', match_by: 'text' }, {}).decision, 'deny');
  assert.equal(evaluate(longPress, { target: 'OTP verification', match_by: 'text' }, {}).decision, 'deny');
  assert.equal(evaluate(longPress, { target: 'Settings', match_by: 'text' }, {}).decision, 'allow');

  const tapPoint = rt.registry.get('android.tap_point');
  assert.equal(tapPoint.deviceConfirms, true);
  assert.equal(rt.registry.validateArgs('android.tap_point', { x: -1, y: 500 }).ok, false);
  assert.equal(rt.registry.validateArgs('android.tap_point', { x: 500, y: 1001 }).ok, false);
  assert.equal(rt.registry.validateArgs('android.tap_point', { x: 500, y: 500 }).ok, true);

  const openUrl = rt.registry.get('android.open_url');
  assert.doesNotMatch(openUrl.description, /\bHTTP or HTTPS\b/i);

  const deviceId = '77777777-7777-4777-8777-777777777777';
  await rt.store.createDevice({
    id: deviceId,
    userId: 'owner',
    platform: 'android',
    name: 'Motorola Edge',
    status: 'active',
    tokenHash: 'd'.repeat(64),
    createdAt: new Date(clock.now()).toISOString(),
    lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
    screenCaptureEnabled: false,
  });

  const touched = await rt.store.touchDevice(deviceId, clock.now() + 1000, {
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
    screenCaptureEnabled: true,
  });
  assert.equal(touched.screenCaptureEnabled, true);

  const statusRes = await rt.registry.execute('android.get_device_status', {}, {
    userId: 'owner',
    store: rt.store,
    now: clock.now,
  });
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.data.devices[0].screenCaptureEnabled, true);
});

test('regression DEF-17: failed fast-route reports canonicalStatus=failed (never succeeded) and does not double-invoke router', async () => {
  clearFastRouterState();
  const clock = makeClock(Date.parse('2026-12-22T10:30:00Z'));
  let llmCalls = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { llmCalls += 1; return { text: 'LLM', functionCalls: [] }; },
    logger: { error() {}, warn() {} },
  });

  const deviceId = '88888888-8888-4888-8888-888888888888';
  await rt.store.createDevice({
    id: deviceId,
    userId: 'owner',
    platform: 'android',
    name: 'Moto G',
    status: 'active',
    tokenHash: '9'.repeat(64),
    createdAt: new Date(clock.now()).toISOString(),
    lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
  });

  const task = await rt.engine.startTask({ userId: 'owner', text: 'open MissingApp' });
  const runP = rt.engine.run(task.id);
  let cmd = null;
  for (let i = 0; i < 20 && !cmd; i++) {
    await new Promise((r) => setTimeout(r, 0));
    cmd = await rt.store.claimNextDeviceCommand(deviceId, clock.now());
  }
  assert.equal(cmd.action, 'open_app');
  await rt.store.completeDeviceCommand(deviceId, cmd.id, {
    ok: false,
    verified: false,
    error: { code: 'APP_NOT_FOUND', message: 'No launchable installed app matched that name.' },
  }, clock.now());
  await runP;

  assert.equal(llmCalls, 0);
  assert.equal(task.fastRoute, 'fast_open_app');
  assert.equal(task.canonicalStatus, 'failed', 'failed tool with zero verified steps must never report succeeded');
  assert.equal(task.result.canonicalStatus, 'failed');
});

test('regression DEF-18: fast-router distinguishes swipe vs scroll and supports Telugu fast commands', async () => {
  clearFastRouterState();
  const clock = makeClock(Date.parse('2026-12-22T11:00:00Z'));
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({ text: 'LLM', functionCalls: [] }),
    logger: { error() {}, warn() {} },
  });
  const deviceId = '99999999-9999-4999-8999-999999999999';
  await rt.store.createDevice({
    id: deviceId,
    userId: 'owner',
    platform: 'android',
    name: 'Moto',
    status: 'active',
    tokenHash: '7'.repeat(64),
    createdAt: new Date(clock.now()).toISOString(),
    lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
  });
  const tctx = { userId: 'owner', store: rt.store, now: clock.now };

  const swipe = matchFastCommand('swipe left', { registry: rt.registry, toolContext: tctx });
  assert.equal(swipe.route, 'fast_swipe');
  assert.deepEqual(swipe.calls[0], { name: 'android.swipe', args: { direction: 'left' } });

  const scroll = matchFastCommand('scroll down', { registry: rt.registry, toolContext: tctx });
  assert.equal(scroll.route, 'fast_scroll');
  assert.deepEqual(scroll.calls[0], { name: 'android.scroll', args: { direction: 'down' } });

  assert.equal(matchFastCommand('వెనక్కి వెళ్ళు', { registry: rt.registry, toolContext: tctx }).calls[0].name, 'android.go_back');
  assert.equal(matchFastCommand('హోమ్', { registry: rt.registry, toolContext: tctx }).calls[0].name, 'android.global_action');
  assert.equal(matchFastCommand('స్క్రీన్ చదువు', { registry: rt.registry, toolContext: tctx }).calls[0].name, 'android.get_visible_state');
  assert.deepEqual(matchFastCommand('వాల్యూమ్ పెంచు', { registry: rt.registry, toolContext: tctx }).calls[0], {
    name: 'android.adjust_volume',
    args: { stream: 'media', action: 'up' },
  });
  assert.deepEqual(matchFastCommand('YouTube ఓపెన్ చేయి', { registry: rt.registry, toolContext: tctx }).calls[0], {
    name: 'android.open_app',
    args: { app_name: 'YouTube' },
  });
});
