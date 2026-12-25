import { ToolError } from '../errors.mjs';

const DEVICE_ONLINE_MS = 90_000;
const COMMAND_TIMEOUT_MS = 45_000; // includes time for the owner to answer on the phone
// The phone decides whether these need the owner's Allow. Older apps reject the extra key, so they never run them unchecked.
const DEVICE_GATED = new Set(['tap_element', 'long_press_element', 'tap_point']);
const ACCESSIBILITY_ACTIONS = new Set([
  'go_back', 'tap_point', 'tap_element', 'long_press_element', 'type_text', 'scroll', 'swipe',
  'get_visible_state', 'search_in_app', 'global_action',
]);
const SNAPSHOT_TTL_MS = 30_000;
const latestDeviceSnapshots = new Map(); // deviceId -> { snapshotId, packageName, observedAt }

export function getLatestDeviceSnapshot(deviceId) {
  return latestDeviceSnapshots.get(deviceId) || null;
}

export function getActiveDevicePackage(userId, store, now = Date.now()) {
  if (!store?.listDevices) return Promise.resolve('');
  return store.listDevices(userId).then((devices) => {
    const active = devices.find((d) =>
      d.platform === 'android' && d.status === 'active' &&
      Number.isFinite(Date.parse(d.lastSeenAt || '')) && now - Date.parse(d.lastSeenAt) <= DEVICE_ONLINE_MS);
    if (!active) return '';
    return latestDeviceSnapshots.get(active.id)?.packageName || '';
  }).catch(() => '');
}
const sensitiveTarget = /\b(password|passcode|passwd|pin|otp|code|verification|one[- ]time|2fa|mfa|cvv|cvc|card number|payment|security code|ssn)\b/i;
const sensitiveValue = /^(?:\d{4,8}|(?:\d[ -]?){13,19})$/;
const searchSubmitTarget = /^(search|find|go|शोध|ढूँढ|వెతు|శోధ)$/i;

function connectedDevices(ctx) {
  const now = ctx.now();
  return ctx.store.listDevices(ctx.userId).then((devices) => devices.filter((device) =>
    device.platform === 'android' && device.status === 'active' &&
    Number.isFinite(Date.parse(device.lastSeenAt || '')) && now - Date.parse(device.lastSeenAt) <= DEVICE_ONLINE_MS
  ));
}

async function selectDevice(ctx, requestedId) {
  const devices = await connectedDevices(ctx);
  if (requestedId) {
    const selected = devices.find((device) => device.id === requestedId);
    if (!selected) throw new ToolError('ANDROID_DEVICE_OFFLINE', 'That Android device is not connected or does not belong to this account.');
    return selected;
  }
  if (devices.length === 0) throw new ToolError('ANDROID_DEVICE_OFFLINE', 'No paired Android device is currently connected. Open EV on the paired phone.');
  if (devices.length > 1) throw new ToolError('ANDROID_DEVICE_AMBIGUOUS', 'More than one Android device is connected. Specify the device_id to control.');
  return devices[0];
}

function availability(ctx) {
  return ctx.store?.hasConnectedDevice?.(ctx.userId)
    ? true
    : 'Pair an Android device and open the EV companion app to connect it.';
}

function makeCommandTool({
  name, description, action, required = [], properties = {}, sideEffects = false,
  permission = 'auto', scanArgs = false, scanFields, summarize, assess, timeoutMs = 50_000, deviceConfirms = false,
}) {
  return {
    name,
    description,
    permission,
    sideEffects,
    timeoutMs,
    deviceConfirms,
    ...(scanArgs ? { scanArgs: true, scanFields } : {}),
    ...(summarize ? { summarize } : {}),
    ...(assess ? { assess } : {}),
    ...(['type_text', 'tap_element', 'long_press_element'].includes(action) ? {
      assess: ({ target, text }) => sensitiveTarget.test(String(target || '')) ||
          (action === 'type_text' && (sensitiveTarget.test(String(text || '')) || sensitiveValue.test(String(text || '').trim())))
        ? { decision: 'deny', category: 'credentials', reason: 'EV will not interact with password, verification, payment, or other sensitive fields.' }
        : { decision: 'allow' },
    } : {}),
    available: availability,
    parameters: { type: 'object', required, properties: {
      ...properties,
      device_id: { type: 'string', minLength: 36, maxLength: 36, description: 'Optional paired device id, required only when multiple phones are connected.' },
    } },
    async run(args, ctx) {
      const device = await selectDevice(ctx, args.device_id);
      if (ACCESSIBILITY_ACTIONS.has(action) && device.accessibilityEnabled !== true) {
        return {
          ok: false,
          error: {
            code: 'ACCESSIBILITY_REQUIRED',
            message: 'Enable EV Accessibility Service manually in Android Settings, then return to the EV companion app.',
            retryable: false,
          },
          verified: false,
        };
      }

      if (args.expected_snapshot_id) {
        const cached = latestDeviceSnapshots.get(device.id);
        if (cached && (cached.snapshotId !== args.expected_snapshot_id || ctx.now() - cached.observedAt > SNAPSHOT_TTL_MS)) {
          return {
            ok: false,
            error: {
              code: 'STALE_SNAPSHOT',
              message: 'The supplied screen snapshot is stale or superseded. Call android.get_visible_state again before acting.',
              retryable: true,
            },
            data: { expectedSnapshotId: args.expected_snapshot_id, latestSnapshotId: cached.snapshotId, latestPackage: cached.packageName },
            verified: false,
          };
        }
      }

      const id = crypto.randomUUID();
      const createdAt = ctx.now();
      const command = {
        id,
        ...(ctx.operationId ? { operationId: ctx.operationId } : {}),
        ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
        userId: ctx.userId,
        deviceId: device.id,
        action,
        arguments: {
          ...Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'device_id')),
          ...(DEVICE_GATED.has(action) ? { gate: 'device' } : {}),
        },
        createdAt,
        expiresAt: createdAt + COMMAND_TIMEOUT_MS,
      };
      const queued = await ctx.store.createDeviceCommand(command);
      if (!queued) {
        return { ok: false, error: { code: 'ANDROID_DEVICE_OFFLINE', message: 'The Android device disconnected before the command could be queued.', retryable: true }, verified: false };
      }
      try {
        const result = await ctx.store.waitForDeviceCommand(id, { signal: ctx.signal, timeoutMs: COMMAND_TIMEOUT_MS });
        if (!result) return { ok: false, error: { code: 'COMMAND_TIMEOUT', message: 'The Android device did not return a command result.', retryable: false }, verified: false };
        const snap = result?.data?.snapshotId || result?.data?.postObservation?.snapshotId;
        if (snap) {
          if (latestDeviceSnapshots.size >= 500 && !latestDeviceSnapshots.has(device.id)) {
            const oldestKey = latestDeviceSnapshots.keys().next().value;
            if (oldestKey !== undefined) latestDeviceSnapshots.delete(oldestKey);
          }
          latestDeviceSnapshots.set(device.id, {
            snapshotId: snap,
            packageName: result?.data?.packageName || result?.data?.postObservation?.packageName || '',
            observedAt: ctx.now(),
          });
        }
        return { ...result, commandId: id, ...(ctx.operationId ? { operationId: ctx.operationId } : {}), ...(ctx.taskId ? { taskId: ctx.taskId } : {}) };
      } finally {
        await ctx.store.cancelDeviceCommand(id);
        await ctx.store.deleteDeviceCommand(id);
      }
    },
  };
}

export const androidGetDeviceStatus = {
  name: 'android.get_device_status',
  description: 'Check the connection and permissions of paired Android devices, including whether EV Accessibility Service is enabled.',
  permission: 'auto',
  timeoutMs: 2000,
  parameters: { type: 'object', properties: {} },
  async run(_args, ctx) {
    const devices = await ctx.store.listDevices(ctx.userId);
    const now = ctx.now();
    return {
      ok: true,
      verified: true,
      verification: 'Read the authenticated owner device registry.',
      data: {
        devices: devices.filter((device) => device.platform === 'android').map((device) => ({
          id: device.id,
          name: device.name,
          connected: device.status === 'active' && Number.isFinite(Date.parse(device.lastSeenAt || '')) && now - Date.parse(device.lastSeenAt) <= DEVICE_ONLINE_MS,
          accessibilityEnabled: device.accessibilityEnabled === true,
          appDiscoveryAvailable: device.appDiscoveryAvailable === true,
          ...(device.screenCaptureEnabled !== undefined ? { screenCaptureEnabled: device.screenCaptureEnabled === true } : {}),
          status: device.status,
          lastSeenAt: device.lastSeenAt,
        })),
      },
    };
  },
};

const deviceId = { type: 'string', minLength: 36, maxLength: 36, description: 'Optional paired device id, required only when multiple phones are connected.' };
const expectedSnapshotId = { type: 'string', minLength: 4, maxLength: 80, description: 'Optional snapshotId from android.get_visible_state; rejects stale UI if the screen changed.' };
export const androidTools = [
  makeCommandTool({
    name: 'android.list_apps',
    description: 'List launchable installed Android applications and their package ids on the connected paired phone.',
    action: 'list_apps',
    timeoutMs: 15_000,
  }),
  makeCommandTool({
    name: 'android.open_app',
    description: 'Launch an installed Android application by its displayed name or package id.',
    action: 'open_app',
    required: ['app_name'],
    properties: { app_name: { type: 'string', minLength: 1, maxLength: 100, description: 'Installed application label or package id.' }, beside: { type: 'boolean', description: 'Open in the other half after global_action split_screen.' } },
    sideEffects: true,
    summarize: ({ app_name }) => `Open Android app "${app_name}"`,
  }),
  makeCommandTool({
    name: 'android.open_url',
    description: 'Open a safe HTTPS URL with an Android application that supports it.',
    action: 'open_url',
    required: ['url'],
    properties: { url: { type: 'string', minLength: 8, maxLength: 2048, description: 'HTTPS URL.' } },
    sideEffects: true,
    scanArgs: true,
    summarize: ({ url }) => `Open URL ${url}`,
  }),
  makeCommandTool({
    name: 'android.go_back',
    description: 'Use Android Accessibility Service to navigate back in the current app.',
    action: 'go_back',
    properties: { expected_snapshot_id: expectedSnapshotId },
    sideEffects: true,
    summarize: () => 'Navigate back on the Android phone',
  }),
  makeCommandTool({
    name: 'android.tap_element',
    description: 'Tap a visible accessible Android UI element by its text, content description, or ref_id (from get_visible_state elements).',
    action: 'tap_element',
    required: ['target', 'match_by'],
    properties: {
      target: { type: 'string', minLength: 1, maxLength: 120, description: 'Visible text, content description, or element ref_id (e.g. el_0).' },
      match_by: { type: 'string', enum: ['text', 'content_description', 'ref_id'], description: 'Which accessible property should match the target.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    deviceConfirms: true,
    scanArgs: true,
    summarize: ({ target }) => `Tap the accessible Android element "${target}"`,
  }),
  makeCommandTool({
    name: 'android.type_text',
    description: 'Enter ordinary non-sensitive text into an accessible Android text field; never use for passwords, codes, payment data, or sensitive account fields.',
    action: 'type_text',
    required: ['target', 'text'],
    properties: {
      target: { type: 'string', minLength: 1, maxLength: 120, description: 'Accessible label, hint, or ref_id of the ordinary text field.' },
      text: { type: 'string', minLength: 1, maxLength: 500, description: 'Ordinary text to enter; never a password, OTP, payment credential, or other sensitive value.' },
      submit: { type: 'boolean', description: 'Optional: press IME Enter/Search after verifying text entry.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    scanArgs: true,
    scanFields: ['action', 'target'],
    summarize: ({ target }) => `Enter ordinary text in the Android field "${target}"`,
  }),
  makeCommandTool({
    name: 'android.scroll',
    description: 'Scroll a visible Android screen or accessible scroll container in the requested direction.',
    action: 'scroll',
    required: ['direction'],
    properties: {
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'], description: 'Scroll direction.' },
      target: { type: 'string', maxLength: 120, description: 'Optional accessible scroll-container label.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    summarize: ({ direction, target }) => `Scroll ${direction}${target ? ` in "${target}"` : ''} on Android`,
  }),
  makeCommandTool({
    name: 'android.get_visible_state',
    description: 'Read limited visible Android interface labels and element refs on request, including bounded summaries of visible app windows for split-screen awareness; excludes text-field values and sensitive UI content.',
    action: 'get_visible_state',
    properties: {
      include_screenshot: { type: 'boolean', description: 'Optional: attach user-consented screen capture frame if active and safe.' },
    },
    timeoutMs: 15_000,
  }),
  makeCommandTool({
    name: 'android.search_in_app',
    description: 'Search in a supported Android app by entering ordinary text in an accessible search field and activating its accessible submit control.',
    action: 'search_in_app',
    required: ['field_target', 'query', 'submit_target', 'submit_match_by'],
    properties: {
      field_target: { type: 'string', minLength: 1, maxLength: 120, description: 'Accessible label or hint for the ordinary search field.' },
      query: { type: 'string', minLength: 1, maxLength: 200, description: 'Non-sensitive search text.' },
      submit_target: { type: 'string', minLength: 1, maxLength: 120, description: 'Visible text or content description of the search submit control.' },
      submit_match_by: { type: 'string', enum: ['text', 'content_description'], description: 'Which accessible property should match the submit control.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    timeoutMs: 15_000,
    scanArgs: true,
    scanFields: ['submit_target'],
    assess: ({ field_target, query, submit_target }) => {
      if (sensitiveTarget.test(String(field_target || '')) ||
          sensitiveTarget.test(String(query || '')) || sensitiveValue.test(String(query || '').trim())) {
        return { decision: 'deny', category: 'credentials', reason: 'EV will not submit passwords, verification codes, payment data, or other sensitive values.' };
      }
      if (!searchSubmitTarget.test(String(submit_target || ''))) {
        return { decision: 'deny', category: 'invalid_search_submit', reason: 'EV only submits a search through an accessible Search, Find, or Go control.' };
      }
      return { decision: 'allow' };
    },
    summarize: ({ field_target, submit_target }) => `Search in "${field_target}" using the "${submit_target}" control`,
  }),
].map((tool) => {
  if (tool.name === 'android.get_device_status') return tool;
  tool.parameters.properties.device_id = deviceId;
  return tool;
});

export const ANDROID_TOOLS = [androidGetDeviceStatus, ...androidTools];

export const EXTENDED_ANDROID_TOOLS = [
  makeCommandTool({
    name: 'android.capture_screen',
    description: 'Capture the current Android screen (requires active user-granted MediaProjection consent; blocks password/OTP screens) plus accessible UI elements for visual understanding.',
    action: 'capture_screen',
    timeoutMs: 15_000,
  }),
  makeCommandTool({
    name: 'android.global_action',
    description: 'Perform a permitted Android global navigation action via AccessibilityService (back, home, recents, notifications, or quick_settings).',
    action: 'global_action',
    required: ['action'],
    properties: {
      action: { type: 'string', enum: ['back', 'home', 'recents', 'notifications', 'quick_settings', 'split_screen'], description: 'System navigation action.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    summarize: ({ action }) => `Perform Android navigation action "${action}"`,
  }),
  makeCommandTool({
    name: 'android.open_settings',
    description: 'Open an Android Settings screen or system panel (wifi, bluetooth, display, sound, battery, accessibility, notifications, apps, location, or general).',
    action: 'open_settings',
    required: ['panel'],
    properties: {
      panel: { type: 'string', enum: ['general', 'wifi', 'bluetooth', 'display', 'sound', 'battery', 'accessibility', 'notifications', 'apps', 'location'], description: 'Settings panel to open.' },
    },
    sideEffects: true,
    summarize: ({ panel }) => `Open Android ${panel} settings`,
  }),
  makeCommandTool({
    name: 'android.media_control',
    description: 'Control active Android media playback using supported MediaSession/AudioManager media key events.',
    action: 'media_control',
    required: ['command'],
    properties: {
      command: { type: 'string', enum: ['play_pause', 'play', 'pause', 'next', 'previous', 'stop'], description: 'Media playback command.' },
    },
    sideEffects: true,
    summarize: ({ command }) => `Send Android media command "${command}"`,
  }),
  makeCommandTool({
    name: 'android.adjust_volume',
    description: 'Adjust Android audio stream volume (up, down, mute, or unmute) within OS-permitted limits.',
    action: 'adjust_volume',
    required: ['stream', 'action'],
    properties: {
      stream: { type: 'string', enum: ['media', 'ring', 'alarm', 'notification'], description: 'Audio stream.' },
      action: { type: 'string', enum: ['up', 'down', 'mute', 'unmute'], description: 'Volume adjustment.' },
    },
    sideEffects: true,
    summarize: ({ stream, action }) => `Adjust Android ${stream} volume (${action})`,
  }),
  makeCommandTool({
    name: 'android.long_press_element',
    description: 'Long-press a visible accessible Android UI element by text, content_description, or ref_id.',
    action: 'long_press_element',
    required: ['target', 'match_by'],
    properties: {
      target: { type: 'string', minLength: 1, maxLength: 120, description: 'Visible text, content description, or ref_id.' },
      match_by: { type: 'string', enum: ['text', 'content_description', 'ref_id'], description: 'Match strategy.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    deviceConfirms: true,
    scanArgs: true,
    summarize: ({ target }) => `Long-press Android element "${target}"`,
  }),
  makeCommandTool({
    name: 'android.tap_point',
    description: 'Tap a point seen in the latest capture_screen image, only when no accessible element fits. x and y run from 0 to 1000 across the screen.',
    action: 'tap_point',
    required: ['x', 'y'],
    properties: {
      x: { type: 'integer', minimum: 0, maximum: 1000, description: 'Normalized X coordinate (0..1000).' },
      y: { type: 'integer', minimum: 0, maximum: 1000, description: 'Normalized Y coordinate (0..1000).' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    deviceConfirms: true,
    summarize: ({ x, y }) => `Tap screen point ${x}, ${y}`,
  }),
  makeCommandTool({
    name: 'android.swipe',
    description: 'Perform an accessible directional swipe gesture on the current Android screen.',
    action: 'swipe',
    required: ['direction'],
    properties: {
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'], description: 'Swipe direction.' },
      distance: { type: 'string', enum: ['short', 'medium', 'long'], description: 'Optional swipe distance.' },
      expected_snapshot_id: expectedSnapshotId,
    },
    sideEffects: true,
    summarize: ({ direction, distance }) => `Swipe ${direction}${distance ? ` (${distance})` : ''} on Android`,
  }),
].map((tool) => {
  tool.parameters.properties.device_id = deviceId;
  return tool;
});
