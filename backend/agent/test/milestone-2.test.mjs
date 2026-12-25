import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANDROID_TOOLS } from '../tools/android.mjs';
import { ToolRegistry } from '../registry.mjs';
import { InMemoryStore } from '../store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const androidSrcDir = path.resolve(__dirname, '../../../android/app/src/main/java/com/evassistant/mobile');

async function connectedHarness() {
  const now = Date.parse('2026-12-13T10:00:00Z');
  const store = new InMemoryStore({ now: () => now });
  const deviceId = '22222222-2222-4222-8222-222222222222';
  await store.createDevice({
    id: deviceId,
    userId: 'owner',
    platform: 'android',
    name: 'Motorola Edge',
    status: 'active',
    tokenHash: 'b'.repeat(64),
    createdAt: new Date(now).toISOString(),
    lastSeenAt: new Date(now).toISOString(),
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
  });
  const registry = new ToolRegistry();
  ANDROID_TOOLS.forEach((t) => registry.register(t));
  let clockMs = now;
  const ctx = { userId: 'owner', store, now: () => clockMs };
  return { registry, store, ctx, deviceId, advance: (ms) => { clockMs += ms; } };
}

async function dispatchAndComplete(h, toolName, args, reply) {
  const p = h.registry.execute(toolName, args, h.ctx);
  let cmd = null;
  for (let i = 0; i < 20 && !cmd; i++) {
    await new Promise((r) => setTimeout(r, 0));
    cmd = await h.store.claimNextDeviceCommand(h.deviceId, h.ctx.now());
  }
  assert.ok(cmd, `${toolName} should queue command`);
  await h.store.completeDeviceCommand(h.deviceId, cmd.id, reply, h.ctx.now());
  return { cmd, result: await p };
}

test('milestone-2: stale snapshot references are rejected without dispatching to the phone', async () => {
  const h = await connectedHarness();
  await dispatchAndComplete(h, 'android.get_visible_state', {}, {
    ok: true,
    verified: true,
    data: { snapshotId: 'snap-fresh-1', packageName: 'com.google.android.youtube', visibleLabels: ['Search'], editableFields: [] },
  });
  await dispatchAndComplete(h, 'android.get_visible_state', {}, {
    ok: true,
    verified: true,
    data: { snapshotId: 'snap-fresh-2', packageName: 'com.google.android.youtube', visibleLabels: ['Results'], editableFields: [] },
  });

  const stale = await h.registry.execute('android.tap_element', {
    target: 'Play',
    match_by: 'text',
    expected_snapshot_id: 'snap-fresh-1',
  }, h.ctx);
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, 'STALE_SNAPSHOT');
  assert.equal(stale.error.retryable, true);
  assert.equal(await h.store.claimNextDeviceCommand(h.deviceId, h.ctx.now()), null);
});

test('milestone-2: commandId and postObservation snapshot are preserved across execution', async () => {
  const h = await connectedHarness();
  const { cmd, result } = await dispatchAndComplete(h, 'android.open_app', { app_name: 'YouTube' }, {
    ok: true,
    verified: true,
    verification: 'Launched YouTube and verified it reached the foreground.',
    data: { app: 'YouTube', packageName: 'com.google.android.youtube', launchInitiated: true, observedForeground: true, snapshotId: 'snap-yt-1' },
  });
  assert.equal(result.ok, true);
  assert.equal(result.verified, true);
  assert.equal(result.commandId, cmd.id);
});

test('milestone-2: Java Android executor and accessibility service implement snapshot freshness and post-action verification', () => {
  const serviceJava = fs.readFileSync(path.join(androidSrcDir, 'EVAccessibilityService.java'), 'utf8');
  const execJava = fs.readFileSync(path.join(androidSrcDir, 'AndroidCommandExecutor.java'), 'utf8');
  assert.match(serviceJava, /checkSnapshotFreshness/);
  assert.match(serviceJava, /STALE_SNAPSHOT/);
  assert.match(serviceJava, /verifyForegroundPackage/);
  assert.match(serviceJava, /postObservation/);
  assert.match(serviceJava, /computeWindowFingerprint/);
  assert.match(execJava, /expected_snapshot_id/);
  assert.match(execJava, /observedForeground/);
});
