// Runtime-neutral HTTP API. handle({method, pathname, headers, body, ip}) -> {status, json} | null.
// Returns null for paths outside /api/agent so the host server can continue routing.
// Auth: owner routes require a short-lived signed bearer; Android device routes use a one-time code or device credential.
import { AgentError } from './errors.mjs';
import { signToken, verifyToken, bearerFrom, safeEqual, RateLimiter } from './auth.mjs';
import { cleanLabel } from './prompt.mjs';
import { looksSensitive } from './redact.mjs';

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
function imageDataMatchesMime(mimeType, data) {
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  if (mimeType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte);
  if (mimeType === 'image/webp') return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  return false;
}
function validCommandResult(body) {
  if (!hasOnlyKeys(body, ['ok', 'data', 'error', 'verified', 'verification']) || typeof body.ok !== 'boolean') return false;
  if (body.verified !== undefined && typeof body.verified !== 'boolean') return false;
  if (body.verification !== undefined && (typeof body.verification !== 'string' || body.verification.length > 300)) return false;
  if (body.data !== undefined && body.data !== null) {
    if (typeof body.data !== 'object') return false;
    try { if (JSON.stringify(body.data).length > 24_000) return false; } catch { return false; }
  }
  if (body.error !== undefined && body.error !== null) {
    if (!hasOnlyKeys(body.error, ['code', 'message', 'retryable']) ||
        typeof body.error.code !== 'string' || body.error.code.length > 80 ||
        typeof body.error.message !== 'string' || body.error.message.length > 500) return false;
  }
  return true;
}

function validTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return '';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return ''; }
}

export function createAgentApi({ engine, store, registry, adapters, env = {}, providers = null, modelRouter = null, routineScheduler = null, waitUntil = (p) => { p.catch(() => {}); }, now = () => Date.now() }) {
  const loginLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  // Backstop in case a client spoofs its IP: caps attempts across everyone (single-owner app).
  const globalLoginLimiter = new RateLimiter({ limit: 30, windowMs: 10 * 60_000, now });
  const taskLimiter = new RateLimiter({ limit: 15, windowMs: 60_000, now });
  const providerTestLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  const visionLimiter = new RateLimiter({ limit: 3, windowMs: 60_000, now });
  const routineLimiter = new RateLimiter({ limit: 10, windowMs: 60_000, now });
  const pairingLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  const pairingCreationLimiter = new RateLimiter({ limit: 5, windowMs: 60_000, now });
  const ttlSeconds = Math.min(72, Math.max(1, Number(env.EV_SESSION_TTL_HOURS) || 12)) * 3600;
  const secret = String(env.EV_SESSION_SECRET || '');
  const passphrase = String(env.EV_OWNER_PASSPHRASE || '');
  const authConfigured = secret.length >= 32 && passphrase.length >= 12;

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
      if (method === 'POST' && (!hasOnlyKeys(body, ['accessibilityEnabled', 'appDiscoveryAvailable']) ||
          typeof body.accessibilityEnabled !== 'boolean' || typeof body.appDiscoveryAvailable !== 'boolean')) {
        return err(400, 'INVALID_DEVICE_STATUS', 'Provide boolean accessibilityEnabled and appDiscoveryAvailable status fields.');
      }
      const device = await deviceFromRequest(headers, store, hashSecret);
      if (!device) return err(401, 'UNAUTHORIZED_DEVICE', 'A valid paired Android device credential is required.');
      const capabilities = method === 'POST'
        ? { accessibilityEnabled: body.accessibilityEnabled, appDiscoveryAvailable: body.appDiscoveryAvailable }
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

    if (a === 'providers' && b === 'test' && seg.length === 2) {
      if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      if (!hasOnlyKeys(body, ['provider']) || !['gemini', 'anthropic', 'openai'].includes(body.provider)) {
        return err(400, 'INVALID_PROVIDER', 'Select a supported provider.');
      }
      if (!providerTestLimiter.take(`provider-test:${userId}`)) return err(429, 'RATE_LIMITED', 'Provider checks are limited. Try again in a minute.');
      if (!modelRouter?.testConnection) return err(503, 'PROVIDER_TEST_UNAVAILABLE', 'Provider checks are unavailable in this runtime.');
      const startedAt = now();
      try { await modelRouter.testConnection(body.provider); }
      catch (error) {
        if (error instanceof AgentError) return err(error.status, error.code, error.message);
        throw error;
      }
      return ok({ test: { provider: body.provider, ok: true, elapsedMs: Math.max(0, now() - startedAt) } });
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
      if (!visionLimiter.take(`vision:${userId}`)) return err(429, 'RATE_LIMITED', 'Image analysis is limited. Try again in a minute.');
      if (!modelRouter?.analyzeImage) return err(503, 'VISION_UNAVAILABLE', 'Image analysis is unavailable in this runtime.');
      let result;
      try {
        result = await modelRouter.analyzeImage({
          prompt: body.prompt.trim(), mimeType: body.mimeType, data: body.imageData,
        });
      } catch (error) {
        if (error instanceof AgentError) return err(error.status, error.code, error.message);
        throw error;
      }
      return ok({ analysis: { text: String(result.text).slice(0, 6000), provider: result.provider } });
    }

    if (a === 'routines') {
      if (seg.length === 1 && method === 'GET') {
        await store.reconcileRoutineRuns(now());
        return ok({ routines: await store.listRoutines(userId, 30), persistence: { durable: store.durable === true } });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!routineLimiter.take(`routine:${userId}`)) return err(429, 'RATE_LIMITED', 'Too many routine changes. Try again in a minute.');
        const runAtPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
        if (!hasOnlyKeys(body, ['name', 'text', 'runAt', 'repeatIntervalMs']) ||
            typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.length > 60 ||
            typeof body.text !== 'string' || body.text.trim().length < 3 || body.text.length > 1000 ||
            typeof body.runAt !== 'string' || !runAtPattern.test(body.runAt) || !Number.isFinite(Date.parse(body.runAt)) ||
            (body.repeatIntervalMs !== undefined && ![0, 86_400_000, 604_800_000].includes(body.repeatIntervalMs))) {
          return err(400, 'INVALID_ROUTINE', 'Provide a name, task, valid run time, and an optional once/daily/weekly interval.');
        }
        if (looksSensitive(body.text)) return err(400, 'SENSITIVE_ROUTINE', 'EV will not schedule tasks containing passwords, verification codes, keys, or payment data.');
        const runAt = Date.parse(body.runAt);
        if (runAt < now() + 60_000 || runAt > now() + 365 * 24 * 60 * 60_000) {
          return err(400, 'INVALID_ROUTINE_TIME', 'Choose a first run at least one minute from now and within one year.');
        }
        if ((await store.listRoutines(userId, 31)).length >= 30) return err(409, 'ROUTINE_LIMIT', 'EV supports up to 30 saved routines.');
        const name = cleanLabel(body.name, 60);
        if (!name) return err(400, 'INVALID_ROUTINE', 'Routine name must contain printable characters.');
        const createdAt = new Date(now()).toISOString();
        const routine = {
          id: crypto.randomUUID(), userId, name, text: body.text.trim(),
          status: 'active', nextRunAt: new Date(runAt).toISOString(),
          repeatIntervalMs: body.repeatIntervalMs || null, createdAt, updatedAt: createdAt,
          lastRunAt: null, runs: [],
        };
        await store.createRoutine(routine);
        return ok({ routine, persistence: { durable: store.durable === true } }, 201);
      }
      if (seg.length === 1) return err(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST.');
      if (b && UUID.test(b) && seg.length === 2) {
        if (method === 'DELETE') {
          if (!routineLimiter.take(`routine:${userId}`)) return err(429, 'RATE_LIMITED', 'Too many routine changes. Try again in a minute.');
          const routine = await store.getRoutine(b, userId);
          if (!routine) return err(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
          const runIsActive = (routine.runs || []).some((run) => ['starting', 'queued', 'running', 'awaiting_approval'].includes(run.status));
          if (['active', 'paused'].includes(routine.status) || runIsActive) return err(409, 'ROUTINE_STILL_ACTIVE', 'Cancel the routine and wait for its current run to finish before deleting its history.');
          await store.deleteRoutine(b, userId);
          return ok({ id: b, deleted: true });
        }
        if (method !== 'GET') return err(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
        const routine = await store.getRoutine(b, userId);
        return routine ? ok({ routine }) : err(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
      }
      if (b && UUID.test(b) && seg.length === 3 && ['pause', 'resume', 'cancel'].includes(c)) {
        if (method !== 'POST') return err(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
        if (!hasOnlyKeys(body, [])) return err(400, 'INVALID_REQUEST', 'Routine controls do not accept arguments.');
        const transition = await store.transitionRoutine(b, userId, c, now());
        if (!transition.ok) {
          if (transition.code === 'ROUTINE_NOT_FOUND') return err(404, transition.code, 'Routine not found.');
          if (transition.code === 'ROUTINE_NOT_ACTIVE') return err(409, transition.code, 'Only an active routine can be paused.');
          return err(409, transition.code, 'Only a paused routine with a remaining scheduled run can be resumed.');
        }
        const routine = transition.routine;
        if (c === 'cancel') {
          for (const run of routine.runs || []) {
            if (!run.taskId || !['starting', 'queued', 'running', 'awaiting_approval'].includes(run.status)) continue;
            await engine.cancel(run.taskId, userId);
          }
          await store.reconcileRoutineRuns(now());
          return ok({ routine: await store.getRoutine(b, userId) });
        }
        return ok({ routine });
      }
      return err(404, 'NOT_FOUND', 'No such routine route.');
    }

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
      const selectedProvider = providers?.providers?.find((provider) => provider.name === providers.primary);
      return ok({
        model: {
          configured: providers ? Boolean(selectedProvider?.configured) : Boolean(env.GEMINI_API_KEY),
          provider: providers?.primary || 'gemini',
          name: String(selectedProvider?.model || env.GEMINI_MODEL || 'gemini-3.8-flash'),
          functionCalling: 'provider-neutral-tool-calling',
          providers: providers?.providers || [],
          fallbacks: providers?.fallbacks || [],
        },
        adapters: adapterStatus,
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
        return ok({ tasks: tasks.map((t) => ({ id: t.id, status: t.status, text: t.text, createdAt: t.createdAt, finishedAt: t.finishedAt, progress: t.progress })) });
      }
      if (seg.length === 1 && method === 'POST') {
        if (!taskLimiter.take(`task:${userId}`)) return err(429, 'RATE_LIMITED', 'Too many tasks. Slow down for a minute.');
        const task = await engine.startTask({
          userId, text: body?.text, history: Array.isArray(body?.history) ? body.history.slice(-20) : [],
          profile: { name: cleanLabel(body?.profile?.name), language: typeof body?.profile?.language === 'string' ? body.profile.language.slice(0, 5) : 'auto', style: body?.profile?.style === 'detailed' ? 'detailed' : 'short' },
          context: { timeZone: validTimeZone(body?.context?.timeZone), voice: body?.context?.voice === true },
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

    if (a === 'memory') {
      if (seg.length === 1 && method === 'GET') {
        return ok({
          memories: (await store.listMemories(userId)).map(({ id, text, createdAt, updatedAt }) => ({ id, text, createdAt, ...(updatedAt ? { updatedAt } : {}) })),
          persistence: { durable: store.durable === true, type: store.durable === true ? 'postgresql' : 'in_memory' },
        });
      }
      if (b === 'delete' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['id']) || typeof body.id !== 'string' || !body.id) return err(400, 'INVALID_REQUEST', 'Provide the memory id.');
        return ok({ deleted: await store.deleteMemory(userId, body.id) });
      }
      if (b === 'update' && seg.length === 2 && method === 'POST') {
        if (!hasOnlyKeys(body, ['id', 'text']) || typeof body.id !== 'string' || !body.id ||
            typeof body.text !== 'string' || body.text.trim().length < 3 || body.text.length > 300) {
          return err(400, 'INVALID_REQUEST', 'Provide a memory id and updated text between 3 and 300 characters.');
        }
        if (looksSensitive(body.text)) return err(400, 'SENSITIVE_MEMORY', 'EV will not store passwords, keys, card numbers or similar secrets.');
        const updated = await store.updateMemory(userId, body.id, body.text.trim());
        return updated ? ok({ updated: true }) : err(404, 'MEMORY_NOT_FOUND', 'Memory not found.');
      }
    }
    return err(404, 'NOT_FOUND', 'No such route.');
  }

  async function ownTask(id, userId) {
    const task = await store.getTask(id, userId);
    if (!task || task.userId !== userId) throw new AgentError('TASK_NOT_FOUND', 'Task not found.', { status: 404 });
    return task;
  }

  return async function handle(req) {
    const pathname = String(req.pathname || '');
    if (pathname !== '/api/agent' && !pathname.startsWith('/api/agent/')) return null;
    try {
      return await route({ method: String(req.method || 'GET').toUpperCase(), pathname, headers: req.headers || {}, body: req.body && typeof req.body === 'object' ? req.body : {}, ip: req.ip || 'unknown' });
    } catch (e) {
      if (e instanceof AgentError) return err(e.status || 500, e.code, e.message);
      console.error('[agent-api] unexpected error:', String(e?.message || e).slice(0, 200));
      return err(500, 'AGENT_INTERNAL', 'The agent hit an internal error.');
    }
  };
}
