// Runtime-neutral HTTP API. handle({method, pathname, headers, body, ip}) -> {status, json} | null.
// Returns null for paths outside /api/agent so the host server can continue routing.
// Auth: owner routes require a short-lived signed bearer; Android device routes use a one-time code or device credential.
import { createRequire } from 'node:module';
import { AgentError } from './errors.mjs';
import { signToken, verifyToken, bearerFrom, safeEqual, RateLimiter } from './auth.mjs';
import { cleanLabel } from './prompt.mjs';
import { looksSensitive } from './redact.mjs';
import { describeConfiguredProviders, SUPPORTED_PROVIDER_IDS, testProviderConnection, analyzeImageWithProviders } from './providers.mjs';
import { rankMemories, MEMORY_CATEGORIES } from './memory.mjs';
import { normalizeTaskState } from './engine.mjs';
import { sanitizeNotificationInput } from './notifications.mjs';

const require = createRequire(import.meta.url);
const { createScheduler } = require('../automation.js');

const OWNER = 'owner';
const DEVICE_ONLINE_MS = 90_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ok = (json, status = 200) => ({ status, json: { ok: true, ...json } });
const err = (status, code, message) => ({ status, json: { ok: false, code, message } });
const hex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const randomHex = (length) => hex(crypto.getRandomValues(new Uint8Array(length)));
async function hashSecret(value) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
function publicDevice(device, now) {
  const lastSeen = Date.parse(device.lastSeenAt || '');
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    status: device.status,
    connected: device.status === 'active' && Number.isFinite(lastSeen) && now - lastSeen <= DEVICE_ONLINE_MS,
    accessibilityEnabled: device.accessibilityEnabled === true,
    appDiscoveryAvailable: device.appDiscoveryAvailable === true,
    screenCaptureEnabled: device.screenCaptureEnabled === true,
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    ...(device.revokedAt ? { revokedAt: device.revokedAt } : {}),
  };
}
function deviceFromRequest(headers, store, hashSecret) {
  const token = bearerFrom(headers);
  return /^[a-f0-9]{64}$/.test(token)
    ? hashSecret(token).then((hash) => store.getDeviceByTokenHash(hash))
    : Promise.resolve(null);
}
function hasOnlyKeys(value, allowed) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.includes(key));
}
function validCommandResult(body) {
  if (!hasOnlyKeys(body, ['ok', 'data', 'error', 'verified', 'verification']) || typeof body.ok !== 'boolean') return false;
  if (body.verified !== undefined && typeof body.verified !== 'boolean') return false;
  if (body.verification !== undefined && (typeof body.verification !== 'string' || body.verification.length > 300)) return false;
  if (body.data !== undefined && body.data !== null) {
    if (typeof body.data !== 'object') return false;
    try {
      const cap = typeof body.data._ephemeralScreenshotBase64 === 'string' ? 320_000 : 24_000;
      if (JSON.stringify(body.data).length > cap) return false;
    } catch { return false; }
  }
  if (body.error !== undefined && body.error !== null) {
    if (!hasOnlyKeys(body.error, ['code', 'message', 'retryable']) ||
        typeof body.error.code !== 'string' || body.error.code.length > 80 ||
        typeof body.error.message !== 'string' || body.error.message.length > 500) return false;
  }
  return true;
}

function normalizeLanguageCode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'auto' || s === 'teluglish') return 'auto';
  if (s === 'english' || s.startsWith('en')) return 'en';
  if (s === 'telugu' || s.startsWith('te')) return 'te';
  if (s === 'hindi' || s.startsWith('hi')) return 'hi';
  return s.slice(0, 5);
}

function validTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return '';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return ''; }
}

function sanitizeVoiceAttribution(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const speaker = ['owner', 'uncertain', 'background_speaker'].includes(raw.speaker) ? raw.speaker : 'uncertain';
  const confidence = Number.isFinite(Number(raw.confidence)) ? Math.min(1, Math.max(0, Number(raw.confidence))) : 0.5;
  const sensitivity = ['low', 'balanced', 'high'].includes(raw.sensitivity) ? raw.sensitivity : 'balanced';
  return { speaker, confidence, enrolled: raw.enrolled === true, sensitivity };
}

function imageDataMatchesMime(mimeType, data) {
  let bytes;
  try {
    bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
  } catch {
    return false;
  }
  if (mimeType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, idx) => bytes[idx] === byte);
  if (mimeType === 'image/webp') {
    return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  }
  return false;
}

export function createAgentApi({ engine, store, registry, adapters, mcpManager = null, env = {}, fetchImpl = globalThis.fetch, waitUntil = (p) => { p.catch(() => {}); }, now = () => Date.now() }) {
  const loginLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  // Backstop in case a client spoofs its IP: caps attempts across everyone (single-owner app).
  const globalLoginLimiter = new RateLimiter({ limit: 30, windowMs: 10 * 60_000, now });
  const taskLimiter = new RateLimiter({ limit: 15, windowMs: 60_000, now });
  const providerTestLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  const visionLimiter = new RateLimiter({ limit: 3, windowMs: 60_000, now });
  const pairingLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  const pairingCreationLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  const ttlSeconds = Math.min(72, Math.max(1, Number(env.EV_SESSION_TTL_HOURS) || 12)) * 3600;
  const secret = String(env.EV_SESSION_SECRET || '');
  const passphrase = String(env.EV_OWNER_PASSPHRASE || '');
  const authConfigured = secret.length >= 32 && passphrase.length >= 12;
  const scheduler = createScheduler({
    store,
    now,
    executeTask: async ({ schedule, idempotencyKey }) => {
      const task = await engine.startTask({
        userId: schedule.userId,
        text: schedule.prompt,
        idempotencyKey,
        context: { timeZone: schedule.timeZone, scheduled: true },
      });
      return engine.run(task.id, schedule.userId);
    },
  });

  async function route({ method, pathname, headers, body, ip }) {
    const seg = pathname.replace(/\/+$/, '').slice('/api/agent'.length).split('/').filter(Boolean);
    const [a, b, c] = seg;

    if (!authConfigured) {
      return err(503, 'AUTH_NOT_CONFIGURED', 'Agent access is not configured. Set EV_SESSION_SECRET (32+ chars) and EV_OWNER_PASSPHRASE (12+ chars) on the server.');
    }

    if (a === 'login' && seg.length === 1) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!globalLoginLimiter.take('login:*') || !loginLimiter.take(`login:${ip}`)) return err(429, 'RATE_LIMITED', 'Too many attempts. Wait a minute and try again.');
      const good = typeof body?.passphrase === 'string' && await safeEqual(body.passphrase, passphrase);
      if (!good) return err(401, 'INVALID_CREDENTIALS', 'Invalid credentials.');
      const { token, expiresAt } = await signToken({ sub: OWNER, scope: 'owner' }, secret, { ttlSeconds, now: now() });
      return ok({ token, expiresAt });
    }

    if (a === 'device' && b === 'pair' && seg.length === 2) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!pairingLimiter.take(`pair:${ip}`)) return err(429, 'RATE_LIMITED', 'Too many pairing attempts. Wait a minute and try again.');
      if (!hasOnlyKeys(body, ['code', 'name', 'platform']) ||
          typeof body.code !== 'string' || !/^[a-f0-9]{48}$/.test(body.code) ||
          typeof body.name !== 'string' || !body.name.trim() || body.name.length > 60 ||
          body.platform !== 'android') {
        return err(400, 'INVALID_PAIRING_REQUEST', 'Provide a valid one-time code, device name, and Android platform.');
      }
      const deviceName = body.name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!deviceName) return err(400, 'INVALID_PAIRING_REQUEST', 'Device name must contain printable characters.');
      const pairing = await store.consumePairing(await hashSecret(body.code), now());
      if (!pairing) return err(401, 'PAIRING_INVALID', 'The pairing code is invalid, expired, or already used.');
      const deviceToken = randomHex(32);
      const device = {
        id: crypto.randomUUID(),
        userId: pairing.userId,
        name: deviceName.slice(0, 60),
        platform: 'android',
        tokenHash: await hashSecret(deviceToken),
        status: 'active',
        createdAt: new Date(now()).toISOString(),
        lastSeenAt: new Date(now()).toISOString(),
        revokedAt: null,
        accessibilityEnabled: false,
        appDiscoveryAvailable: true,
      };
      await store.createDevice(device);
      return ok({ deviceId: device.id, deviceToken, device: publicDevice(device, now()) }, 201);
    }

    if (a === 'device' && b === 'status' && seg.length === 2) {
      if (!['GET', 'POST'].includes(method)) return err(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST.');
      if (method === 'POST' && (!hasOnlyKeys(body, ['accessibilityEnabled', 'appDiscoveryAvailable', 'screenCaptureEnabled']) ||
          typeof body.accessibilityEnabled !== 'boolean' || typeof body.appDiscoveryAvailable !== 'boolean' ||
          (body.screenCaptureEnabled !== undefined && typeof body.screenCaptureEnabled !== 'boolean'))) {
        return err(400, 'INVALID_DEVICE_STATUS', 'Provide boolean accessibilityEnabled and appDiscoveryAvailable status fields.');
      }
      const device = await deviceFromRequest(headers, store, hashSecret);
      if (!device) return err(401, 'UNAUTHORIZED_DEVICE', 'A valid paired Android device credential is required.');
      const capabilities = method === 'POST'
        ? {
          accessibilityEnabled: body.accessibilityEnabled,
          appDiscoveryAvailable: body.appDiscoveryAvailable,
          ...(body.screenCaptureEnabled !== undefined ? { screenCaptureEnabled: body.screenCaptureEnabled } : {}),
        }
        : undefined;
      const active = await store.touchDevice(device.id, now(), capabilities);
      if (!active) return err(401, 'UNAUTHORIZED_DEVICE', 'This Android device has been revoked.');
      return ok({ device: publicDevice(active, now()) });
    }

    if (a === 'device' && b === 'disconnect' && seg.length === 2) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!hasOnlyKeys(body, [])) return err(400, 'INVALID_REQUEST', 'Device disconnect does not accept arguments.');
      const device = await deviceFromRequest(headers, store, hashSecret);
      if (!device) return err(401, 'UNAUTHORIZED_DEVICE', 'A valid paired Android device credential is required.');
      const revoked = await store.revokeDevice(device.userId, device.id, now());
      if (!revoked) return err(401, 'UNAUTHORIZED_DEVICE', 'This Android device has already been revoked.');
      return ok({ deviceId: device.id, disconnected: true });
    }

    if (a === 'device' && b === 'commands' && c === 'next' && seg.length === 3) {
      if (method !== 'GET') return err(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const device = await deviceFromRequest(headers, store, hashSecret);
      if (!device) return err(401, 'UNAUTHORIZED_DEVICE', 'A valid paired Android device credential is required.');
      const active = await store.touchDevice(device.id, now());
      if (!active) return err(401, 'UNAUTHORIZED_DEVICE', 'This Android device has been revoked.');
      return ok({ command: await store.claimNextDeviceCommand(device.id, now()) });
    }

    if (a === 'device' && b === 'commands' && c && seg[3] === 'result' && seg.length === 4) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(c) || !validCommandResult(body)) {
        return err(400, 'INVALID_COMMAND_RESULT', 'Provide a valid command id and structured command result.');
      }
      const device = await deviceFromRequest(headers, store, hashSecret);
      if (!device) return err(401, 'UNAUTHORIZED_DEVICE', 'A valid paired Android device credential is required.');
      const accepted = await store.completeDeviceCommand(device.id, c, body, now());
      if (!accepted) return err(409, 'COMMAND_NOT_PENDING', 'This command is unknown, expired, or was already completed.');
      return ok({ commandId: c, accepted: true });
    }

    const claims = await verifyToken(bearerFrom(headers), secret, { scope: 'owner', now: now() });
    if (!claims || claims.sub !== OWNER) return err(401, 'UNAUTHORIZED', 'Sign in to use the agent.');
    const userId = claims.sub;

    if (a === 'conversations') {
      if (seg.length === 1 && method === 'GET') {
        return ok({
          conversations: await store.listConversations(userId),
          persistence: { durable: store.durable === true, type: store.durable === true ? 'postgresql' : 'in_memory' },
        });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!hasOnlyKeys(body, ['id', 'title']) || (body.id !== undefined && (typeof body.id !== 'string' || !UUID.test(body.id))) ||
            (body.title !== undefined && (typeof body.title !== 'string' || body.title.length > 120))) {
          return err(400, 'INVALID_CONVERSATION', 'Provide a valid conversation id and title.');
        }
        const id = body.id || crypto.randomUUID();
        const conversation = await store.createConversation(userId, id, cleanLabel(body.title || 'New conversation', 120) || 'New conversation');
        return ok({
          conversation,
          persistence: { durable: store.durable === true, type: store.durable === true ? 'postgresql' : 'in_memory' },
        }, 201);
      }
      if (seg.length === 2 && UUID.test(b) && method === 'GET') {
        const conversation = await store.getConversation(userId, b);
        return conversation ? ok({ conversation }) : err(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
      }
      if (seg.length === 3 && UUID.test(b) && c === 'messages' && method === 'POST') {
        if (!hasOnlyKeys(body, ['id', 'role', 'text']) || typeof body.id !== 'string' || !UUID.test(body.id) ||
            !['user', 'assistant'].includes(body.role) || typeof body.text !== 'string' ||
            !body.text.trim() || body.text.length > 12_000) {
          return err(400, 'INVALID_MESSAGE', 'Provide a valid message id, role, and text (up to 12,000 characters).');
        }
        const conversation = await store.appendConversationMessage(userId, b, {
          id: body.id, role: body.role, text: body.text.trim(),
        });
        return conversation ? ok({ conversation }) : err(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found or archived.');
      }
      if (seg.length === 3 && UUID.test(b) && c === 'archive' && method === 'POST') {
        if (!hasOnlyKeys(body, [])) return err(400, 'INVALID_REQUEST', 'Archive does not accept arguments.');
        return await store.archiveConversation(userId, b)
          ? ok({ archived: true })
          : err(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
      }
      if (seg.length === 2 && UUID.test(b) && method === 'DELETE') {
        const deleted = await store.deleteConversation(userId, b);
        return deleted ? ok({ deleted: true }) : err(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
      }
      return err(405, 'METHOD_NOT_ALLOWED', 'Unsupported conversation operation.');
    }

    if (a === 'status' && seg.length === 1) {
      if (method !== 'GET') return err(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const ownerDevices = await store.listDevices(userId);
      const androidDevices = ownerDevices.filter((device) => device.platform === 'android' && device.status === 'active');
      const adapterStatus = adapters.status();
      adapterStatus.android = {
        state: store.hasConnectedDevice?.(userId) ? 'connected' : androidDevices.length ? 'disconnected' : 'not_configured',
      };
      return ok({
        model: {
          configured: Boolean(env.GEMINI_API_KEY || env.OPENAI_API_KEY || env.OPENROUTER_API_KEY || env.GROQ_API_KEY || env.DEEPSEEK_API_KEY || env.ANTHROPIC_API_KEY),
          name: String(env.GEMINI_MODEL || 'gemini-3.8-flash'),
          functionCalling: 'gemini-function-declarations',
          providers: describeConfiguredProviders(env),
        },
        adapters: adapterStatus,
        tts: {
          configured: Boolean(String(env.ELEVENLABS_API_KEY || '').trim()),
          provider: 'elevenlabs',
          voiceId: String(env.ELEVENLABS_VOICE_ID || 'oyjIr5XAhIyRjfNq6spl').trim(),
          modelId: String(env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2').trim(),
        },
        tools: registry.list({ env: engine.toolEnv, userId }),
        limits: { maxSteps: engine.cfg.maxSteps, maxToolCalls: engine.cfg.maxToolCalls, approvalTtlMs: engine.cfg.approvalTtlMs },
        persistence: store.durable === true
          ? { type: 'postgresql', durable: true }
          : { type: 'in_memory', durable: false, note: 'Persistent memory and agent records are unavailable until DATABASE_URL is configured. In-memory records are lost when the backend restarts.' },
      });
    }

    if (a === 'tools' && seg.length === 1) {
      if (method !== 'GET') return err(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      return ok({ tools: registry.list({ env: engine.toolEnv, userId }) });
    }

    if (a === 'skills') {
      if (seg.length === 1 && method === 'GET') {
        return ok({ skills: registry.list({ env: engine.toolEnv, userId }) });
      }
      if (b === 'toggle' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['name', 'enabled']) || typeof body.name !== 'string' || typeof body.enabled !== 'boolean') {
          return err(400, 'INVALID_REQUEST', 'Provide skill/tool name and boolean enabled.');
        }
        const okToggle = registry.setOwnerEnabled(body.name, body.enabled);
        if (!okToggle) return err(404, 'SKILL_NOT_FOUND', 'No skill or tool with that name is registered.');
        return ok({ name: body.name, enabledByOwner: body.enabled });
      }
    }

    if (a === 'devices' && seg.length === 1) {
      if (method !== 'GET') return err(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const devices = await store.listDevices(userId);
      return ok({ devices: devices.map((device) => publicDevice(device, now())) });
    }

    if (a === 'devices' && b === 'pairings' && seg.length === 2) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!hasOnlyKeys(body, [])) return err(400, 'INVALID_REQUEST', 'Pairing code requests do not accept arguments.');
      if (!pairingCreationLimiter.take(`pairing:${userId}`)) return err(429, 'RATE_LIMITED', 'Too many pairing codes were requested. Wait a minute and try again.');
      const code = randomHex(24);
      const createdAt = now();
      const expiresAt = createdAt + 5 * 60_000;
      await store.createPairing({
        id: crypto.randomUUID(), userId, codeHash: await hashSecret(code),
        status: 'pending', createdAt, expiresAt,
      });
      return ok({ code, expiresAt });
    }

    if (a === 'devices' && b && c === 'revoke' && seg.length === 3) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!hasOnlyKeys(body, [])) return err(400, 'INVALID_REQUEST', 'Device revocation does not accept arguments.');
      const revoked = await store.revokeDevice(userId, b, now());
      if (!revoked) return err(404, 'DEVICE_NOT_FOUND', 'No active device with that id belongs to this account.');
      return ok({ deviceId: b, revoked: true });
    }

    if (a === 'tasks') {
      if (seg.length === 1 && method === 'GET') {
        const tasks = await store.listTasks(userId, 30);
        return ok({ tasks: tasks.map((t) => ({ id: t.id, status: t.status, canonicalStatus: t.canonicalStatus || t.status, taskState: t.taskState || normalizeTaskState(t.status, t.canonicalStatus, t.receipts), text: t.text, createdAt: t.createdAt, finishedAt: t.finishedAt, progress: t.progress, receiptCount: Array.isArray(t.receipts) ? t.receipts.length : 0 })) });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!taskLimiter.take(`task:${userId}`)) return err(429, 'RATE_LIMITED', 'Too many tasks. Slow down for a minute.');
        const idempotencyKey = typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim()
          : typeof headers['idempotency-key'] === 'string' ? headers['idempotency-key'].trim() : null;
        const existing = idempotencyKey && typeof store.getTaskByIdempotencyKey === 'function'
          ? await store.getTaskByIdempotencyKey(userId, idempotencyKey.slice(0, 128))
          : null;
        if (existing) {
          return ok({ deduplicated: true, task: await engine.view(existing) }, 200);
        }
        const voiceAttribution = sanitizeVoiceAttribution(body?.context?.voiceAttribution);
        const task = await engine.startTask({
          userId, text: body?.text, history: Array.isArray(body?.history) ? body.history.slice(-20) : [],
          idempotencyKey,
          profile: { name: cleanLabel(body?.profile?.name), language: normalizeLanguageCode(body?.profile?.language), style: body?.profile?.style === 'detailed' ? 'detailed' : 'short' },
          context: { timeZone: validTimeZone(body?.context?.timeZone), voice: body?.context?.voice === true, ...(voiceAttribution ? { voiceAttribution } : {}), fastRoute: body?.context?.fastRoute === true, activePackage: typeof body?.context?.activePackage === 'string' ? body.context.activePackage.slice(0, 120) : '' },
        });
        if (body?.wait === true) {
          const completed = await engine.run(task.id, userId);
          return ok({ task: await engine.view(completed) });
        }
        waitUntil(engine.run(task.id, userId));
        return ok({ task: await engine.view(task) }, 202);
      }
      if (b && seg.length === 2 && method === 'GET') {
        const task = await ownTask(b, userId);
        return ok({ task: await engine.view(task) });
      }
      if (b && c === 'receipts' && seg.length === 3 && method === 'GET') {
        const task = await ownTask(b, userId);
        const canonical = task.canonicalStatus || task.status;
        return ok({ taskId: task.id, canonicalStatus: canonical, taskState: task.taskState || normalizeTaskState(task.status, canonical, task.receipts), checkpoint: task.checkpoint || null, receipts: task.receipts || [] });
      }
      if (b && c === 'cancel' && seg.length === 3 && method === 'POST') {
        await ownTask(b, userId);
        const task = await engine.cancel(b, userId);
        return ok({ task: await engine.view(task) });
      }
      return err(seg.length > 1 && !['GET', 'POST'].includes(method) ? 405 : 404, 'NOT_FOUND', 'No such route.');
    }

    if (a === 'approvals' && b && seg.length === 2 && method === 'POST') {
      const { task, resume } = await engine.resolveApproval({ approvalId: b, userId, decision: body?.decision });
      if (body?.wait === true) await resume(); else waitUntil(resume());
      return ok({ task: await engine.view(task) });
    }

    if (a === 'schedules') {
      if (seg.length === 1 && method === 'GET') {
        return ok({ schedules: await store.listSchedules(userId) });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!hasOnlyKeys(body, ['title', 'prompt', 'kind', 'timeZone', 'timeOfDay', 'intervalMs', 'runAt', 'safeRetry', 'maxRetries', 'notifyOnRun'])) {
          return err(400, 'INVALID_SCHEDULE', 'Unsupported schedule parameters.');
        }
        try {
          const schedule = await scheduler.createSchedule({ userId, ...body });
          return ok({ schedule }, 201);
        } catch (e) {
          return err(400, 'INVALID_SCHEDULE', String(e?.message || 'Invalid schedule.'));
        }
      }
      if (b === 'tick' && seg.length === 2 && method === 'POST') {
        const executed = await scheduler.tick({ userId });
        return ok({ executedCount: executed.length, runs: executed });
      }
      if (b && c === 'runs' && seg.length === 3 && method === 'GET') {
        const schedule = await store.getSchedule(b, userId);
        if (!schedule) return err(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found.');
        return ok({ runs: await store.listScheduleRuns(userId, b) });
      }
      if (b && ['pause', 'resume', 'cancel'].includes(c) && seg.length === 3 && method === 'POST') {
        const updated = c === 'pause'
          ? await scheduler.pauseSchedule(userId, b)
          : c === 'resume'
            ? await scheduler.resumeSchedule(userId, b)
            : await scheduler.cancelSchedule(userId, b);
        if (!updated) return err(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found.');
        return ok({ schedule: updated });
      }
    }

    if (a === 'notifications') {
      if (seg.length === 1 && method === 'GET') {
        const settings = await store.getNotificationSettings(userId);
        const items = settings.enabled ? await store.listNotifications(userId, 20) : [];
        return ok({ settings, notifications: items });
      }
      if (b === 'settings' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['enabled', 'allowContextRead']) || typeof body.enabled !== 'boolean' || typeof body.allowContextRead !== 'boolean') {
          return err(400, 'INVALID_REQUEST', 'Provide boolean enabled and allowContextRead.');
        }
        const settings = await store.setNotificationSettings(userId, { enabled: body.enabled, allowContextRead: body.allowContextRead });
        if (!settings.enabled) await store.clearNotifications(userId);
        return ok({ settings });
      }
      if (b === 'ingest' && seg.length === 2 && method === 'POST') {
        const settings = await store.getNotificationSettings(userId);
        if (!settings.enabled || !settings.allowContextRead) {
          return err(403, 'NOTIFICATION_OPT_IN_REQUIRED', 'Notification context reading is disabled until the owner explicitly opts in.');
        }
        if (!hasOnlyKeys(body, ['app', 'title', 'body'])) {
          return err(400, 'INVALID_NOTIFICATION', 'Provide app, title, and body fields only.');
        }
        const item = sanitizeNotificationInput(body, now());
        if (!item) return err(400, 'INVALID_NOTIFICATION', 'Notification content is empty.');
        await store.addNotification(userId, item);
        return ok({ notification: item }, 201);
      }
      if (b === 'clear' && seg.length === 2 && method === 'POST') {
        await store.clearNotifications(userId);
        return ok({ cleared: true });
      }
    }

    if (a === 'memory') {
      if (seg.length === 1 && method === 'GET') {
        try {
          const settings = typeof store.getMemorySettings === 'function' ? await store.getMemorySettings(userId) : { enabled: true };
          const items = await store.listMemories(userId);
          return ok({
            memories: items.map(({ id, text, type, category, source, confidence, importance, createdAt, updatedAt, lastUsedAt, expiresAt, links, provenance, userApproved, correctedAt }) => ({
              id, text,
              ...(type ? { type } : {}),
              ...(category ? { category } : {}),
              ...(source ? { source } : {}),
              ...(confidence != null ? { confidence } : {}),
              ...(importance != null ? { importance } : {}),
              createdAt,
              ...(updatedAt ? { updatedAt } : {}),
              ...(correctedAt ? { correctedAt } : {}),
              ...(lastUsedAt ? { lastUsedAt } : {}),
              ...(expiresAt ? { expiresAt } : {}),
              ...(Array.isArray(links) && links.length ? { links } : {}),
              ...(provenance ? { provenance } : {}),
              ...(userApproved !== undefined ? { userApproved } : {}),
            })),
            settings,
            persistence: { durable: store.durable === true, type: store.durable === true ? 'postgresql' : 'in_memory' },
          });
        } catch {
          return err(503, 'MEMORY_UNAVAILABLE', 'Persistent memory is temporarily unavailable.');
        }
      }
      if (b === 'settings' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['enabled']) || typeof body.enabled !== 'boolean') {
          return err(400, 'INVALID_REQUEST', 'Provide boolean "enabled".');
        }
        try {
          const settings = await store.setMemorySettings(userId, { enabled: body.enabled });
          return ok({ settings });
        } catch {
          return err(503, 'MEMORY_UNAVAILABLE', 'Persistent memory is temporarily unavailable.');
        }
      }
      if (b === 'search' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['query', 'limit']) || typeof body.query !== 'string') {
          return err(400, 'INVALID_REQUEST', 'Provide a search query string.');
        }
        try {
          const settings = typeof store.getMemorySettings === 'function' ? await store.getMemorySettings(userId) : { enabled: true };
          if (settings.enabled === false) return ok({ memories: [], settings });
          const limit = Number.isInteger(body.limit) ? Math.min(30, Math.max(1, body.limit)) : 10;
          const ranked = rankMemories(await store.listMemories(userId), body.query, { now: now(), limit });
          return ok({ memories: ranked, settings });
        } catch {
          return err(503, 'MEMORY_UNAVAILABLE', 'Persistent memory is temporarily unavailable.');
        }
      }
      if (b === 'delete' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['id']) || typeof body.id !== 'string' || !body.id) return err(400, 'INVALID_REQUEST', 'Provide the memory id.');
        return ok({ deleted: await store.deleteMemory(userId, body.id) });
      }
      if (b === 'update' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['id', 'text', 'type', 'category', 'importance', 'expiresAt']) || typeof body.id !== 'string' || !body.id ||
            (body.text !== undefined && (typeof body.text !== 'string' || body.text.trim().length < 3 || body.text.length > 300)) ||
            (body.category !== undefined && !MEMORY_CATEGORIES.has(body.category))) {
          return err(400, 'INVALID_REQUEST', 'Provide a memory id and valid updated memory fields.');
        }
        if (body.text === undefined && body.type === undefined && body.category === undefined && body.importance === undefined && body.expiresAt === undefined) {
          return err(400, 'INVALID_REQUEST', 'Provide updated memory fields.');
        }
        if (body.text !== undefined && looksSensitive(body.text)) return err(400, 'SENSITIVE_MEMORY', 'EV will not store passwords, keys, card numbers or similar secrets.');
        const patch = {
          ...(body.text !== undefined ? { text: body.text.trim() } : {}),
          ...(body.type !== undefined ? { type: body.type } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(body.importance !== undefined ? { importance: body.importance } : {}),
          ...(body.expiresAt !== undefined ? { expiresAt: body.expiresAt } : {}),
        };
        const updated = await store.updateMemory(userId, body.id, patch);
        return updated ? ok({ updated: true }) : err(404, 'MEMORY_NOT_FOUND', 'Memory not found.');
      }
    }
    if (a === 'models' && seg.length === 1 && method === 'GET') {
      return ok({
        defaultModel: String(env.GEMINI_MODEL || 'gemini-3.8-flash'),
        providers: describeConfiguredProviders(env),
      });
    }

    if (a === 'providers' && b === 'test' && seg.length === 2) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      const providerId = typeof body?.provider === 'string' ? body.provider.trim().toLowerCase() : '';
      if (!hasOnlyKeys(body, ['provider']) || !SUPPORTED_PROVIDER_IDS.includes(providerId)) {
        return err(400, 'INVALID_PROVIDER', 'Select a supported provider.');
      }
      if (!providerTestLimiter.take(`provider-test:${userId}`)) {
        return err(429, 'RATE_LIMITED', 'Provider checks are limited. Try again in a minute.');
      }
      const startedAt = now();
      try {
        await testProviderConnection({ provider: providerId, env, fetchImpl });
      } catch (error) {
        if (error instanceof AgentError) return err(error.status, error.code, error.message);
        throw error;
      }
      return ok({ test: { provider: providerId, ok: true, elapsedMs: Math.max(0, now() - startedAt) } });
    }

    if (a === 'vision' && seg.length === 1) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!hasOnlyKeys(body, ['prompt', 'mimeType', 'imageData']) ||
          typeof body.prompt !== 'string' || body.prompt.trim().length < 3 || body.prompt.length > 1000 ||
          !['image/jpeg', 'image/png', 'image/webp'].includes(body.mimeType) ||
          typeof body.imageData !== 'string' ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.imageData) ||
          body.imageData.length < 16 || body.imageData.length > 1_400_000) {
        return err(400, 'INVALID_IMAGE_REQUEST', 'Provide a prompt and a valid JPEG, PNG, or WebP image up to 1 MB.');
      }
      const decodedBytes = body.imageData.length * 3 / 4 - (body.imageData.endsWith('==') ? 2 : body.imageData.endsWith('=') ? 1 : 0);
      if (decodedBytes > 1_000_000) return err(413, 'IMAGE_TOO_LARGE', 'Images are limited to 1 MB.');
      if (!imageDataMatchesMime(body.mimeType, body.imageData)) {
        return err(400, 'INVALID_IMAGE_DATA', 'Image bytes do not match the declared JPEG, PNG, or WebP type.');
      }
      if (!visionLimiter.take(`vision:${userId}`)) {
        return err(429, 'RATE_LIMITED', 'Image analysis is limited. Try again in a minute.');
      }
      let result;
      try {
        result = await analyzeImageWithProviders({
          prompt: body.prompt.trim(),
          mimeType: body.mimeType,
          data: body.imageData,
          env,
          fetchImpl,
        });
      } catch (error) {
        if (error instanceof AgentError) return err(error.status, error.code, error.message);
        throw error;
      }
      return ok({ analysis: { text: String(result.text).slice(0, 6000), provider: result.provider, model: result.model } });
    }

    if (a === 'commands' && b === 'history' && seg.length === 2 && method === 'GET') {
      const tasks = await store.listTasks(userId, 50);
      return ok({
        history: tasks.map((t) => ({
          id: t.id,
          text: t.text,
          status: t.status,
          canonicalStatus: t.canonicalStatus || t.status,
          taskState: t.taskState || normalizeTaskState(t.status, t.canonicalStatus, t.receipts),
          fastRoute: t.fastRoute || null,
          clocks: t.clocks || null,
          receiptCount: Array.isArray(t.receipts) ? t.receipts.length : 0,
          createdAt: t.createdAt,
          finishedAt: t.finishedAt || null,
        })),
      });
    }

    if (a === 'app-notes') {
      if (seg.length === 1 && method === 'GET') {
        return ok({ appNotes: typeof store.listAppNotes === 'function' ? await store.listAppNotes(userId) : [] });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!hasOnlyKeys(body, ['app', 'note']) || typeof body.app !== 'string' || typeof body.note !== 'string') {
          return err(400, 'INVALID_APP_NOTE', 'Provide app and note strings.');
        }
        if (looksSensitive(body.note)) return err(400, 'SENSITIVE_APP_NOTE', 'EV will not store passwords, keys, or secrets in app notes.');
        const saved = typeof store.setAppNote === 'function' ? await store.setAppNote(userId, body.app, body.note) : null;
        if (!saved) return err(400, 'APP_NOTE_LIMIT', 'App note could not be saved (limit 10 apps, 5 notes per app, 200 characters).');
        return ok({ appNote: saved }, 201);
      }
      if (seg.length === 1 && method === 'DELETE') {
        if (!hasOnlyKeys(body, ['app']) || typeof body.app !== 'string') return err(400, 'INVALID_REQUEST', 'Provide app name.');
        const deleted = typeof store.deleteAppNotes === 'function' ? await store.deleteAppNotes(userId, body.app) : false;
        return ok({ deleted });
      }
    }

    if (a === 'routines') {
      if (seg.length === 1 && method === 'GET') {
        return ok({ routines: typeof store.listRoutines === 'function' ? await store.listRoutines(userId) : [] });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!hasOnlyKeys(body, ['title', 'steps', 'timeZone']) || typeof body.title !== 'string' || !Array.isArray(body.steps) || !body.steps.length || body.steps.length > 10) {
          return err(400, 'INVALID_ROUTINE', 'Provide a title and 1-10 step prompts.');
        }
        const steps = body.steps.map((s) => String(s || '').trim()).filter((s) => s.length > 0 && s.length <= 400);
        if (!steps.length || steps.some((s) => looksSensitive(s))) {
          return err(400, 'INVALID_ROUTINE', 'Routine steps must be non-empty and free of credentials.');
        }
        const nowIso = new Date(now()).toISOString();
        const routine = {
          id: crypto.randomUUID(),
          userId,
          title: cleanLabel(body.title, 80),
          steps,
          timeZone: validTimeZone(body.timeZone) || 'UTC',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const saved = typeof store.createRoutine === 'function' ? await store.createRoutine(routine) : routine;
        return ok({ routine: saved }, 201);
      }
      if (b && seg.length === 2 && method === 'DELETE') {
        const deleted = typeof store.deleteRoutine === 'function' ? await store.deleteRoutine(b, userId) : false;
        return deleted ? ok({ deleted: true }) : err(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
      }
      if (b && c === 'run' && seg.length === 3 && method === 'POST') {
        const routine = typeof store.getRoutine === 'function' ? await store.getRoutine(b, userId) : null;
        if (!routine) return err(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
        const prompt = routine.steps.map((s, idx) => `Step ${idx + 1}: ${s}`).join('\n');
        const task = await engine.startTask({
          userId,
          text: prompt.slice(0, 3900),
          context: { timeZone: routine.timeZone, routineId: routine.id },
        });
        if (body?.wait === true) {
          const completed = await engine.run(task.id, userId);
          return ok({ routine, task: await engine.view(completed) });
        }
        waitUntil(engine.run(task.id, userId));
        return ok({ routine, task: await engine.view(task) }, 202);
      }
    }

    if (a === 'mcp' && b === 'servers') {
      if (seg.length === 2 && method === 'GET') {
        return ok({ servers: mcpManager ? mcpManager.list() : [] });
      }
      if (seg.length === 3 && c === 'refresh' && method === 'POST') {
        const results = mcpManager ? await mcpManager.refreshAll() : [];
        return ok({ results, servers: mcpManager ? mcpManager.list() : [] });
      }
    }

    return err(404, 'NOT_FOUND', 'No such route.');
  }

  async function ownTask(id, userId) {
    const task = await store.getTask(id, userId);
    if (!task || task.userId !== userId) throw new AgentError('TASK_NOT_FOUND', 'Task not found.', { status: 404 });
    return task;
  }

  async function handle(req) {
    const pathname = String(req.pathname || '');
    if (pathname !== '/api/agent' && !pathname.startsWith('/api/agent/')) return null;
    try {
      return await route({ method: String(req.method || 'GET').toUpperCase(), pathname, headers: req.headers || {}, body: req.body && typeof req.body === 'object' ? req.body : {}, ip: req.ip || 'unknown' });
    } catch (e) {
      if (e instanceof AgentError) return err(e.status || 500, e.code, e.message);
      console.error('[agent-api] unexpected error:', String(e?.message || e).slice(0, 200));
      return err(500, 'AGENT_INTERNAL', 'The agent hit an internal error.');
    }
  }
  handle.scheduler = scheduler;
  return handle;
}
