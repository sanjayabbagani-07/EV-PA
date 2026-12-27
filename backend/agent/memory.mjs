// Contextual memory normalization, expiry filtering, relevance/recency ranking, and provenance.
import { looksSensitive, redact } from './redact.mjs';

export const MEMORY_TYPES = new Set(['fact', 'preference', 'routine', 'summary', 'context']);
export const MEMORY_SOURCES = new Set(['user', 'conversation_summary', 'task', 'inference', 'observation', 'owner_correction']);
export const MEMORY_CATEGORIES = new Set([
  'confirmed_fact',
  'user_preference',
  'temporary_task',
  'model_inference',
  'unverified_observation',
]);

function inferCategory(type, source, userApproved) {
  if (source === 'inference') return 'model_inference';
  if (source === 'observation') return 'unverified_observation';
  if (type === 'preference' || type === 'routine') return 'user_preference';
  if (type === 'context' || type === 'summary' || source === 'task' || source === 'conversation_summary') return 'temporary_task';
  if (userApproved === false) return 'unverified_observation';
  return 'confirmed_fact';
}

const STOP_WORDS = new Set(['the', 'is', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'my', 'i', 'me', 'you', 'it', 'that', 'this', 'with', 'be', 'are', 'was', 'at']);

export function tokenize(text) {
  return [...new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !STOP_WORDS.has(w)),
  )];
}

export function normalizeMemoryMeta(meta = {}, now = Date.now()) {
  const type = MEMORY_TYPES.has(meta.type) ? meta.type : 'fact';
  const source = MEMORY_SOURCES.has(meta.source) ? meta.source : 'user';
  const requestedCategory = MEMORY_CATEGORIES.has(meta.category)
    ? meta.category
    : inferCategory(type, source, meta.userApproved);
  // Uncertain assumptions/observations never become permanent confirmed facts without explicit owner approval.
  const isUncertain = requestedCategory === 'model_inference' || requestedCategory === 'unverified_observation';
  const category = (requestedCategory === 'confirmed_fact' && meta.userApproved === false)
    ? 'unverified_observation'
    : requestedCategory;
  let confidence = Number.isFinite(Number(meta.confidence))
    ? Math.min(1, Math.max(0.1, Number(meta.confidence)))
    : (category === 'model_inference' ? 0.6 : category === 'unverified_observation' ? 0.45 : 0.9);
  if (category === 'model_inference') confidence = Math.min(confidence, 0.65);
  if (category === 'unverified_observation') confidence = Math.min(confidence, 0.5);
  const importance = Number.isFinite(Number(meta.importance))
    ? Math.min(10, Math.max(1, Math.round(Number(meta.importance))))
    : (isUncertain ? 3 : 5);
  let expiresAt = null;
  if (meta.expiresAt) {
    const parsed = typeof meta.expiresAt === 'number' ? meta.expiresAt : Date.parse(meta.expiresAt);
    if (Number.isFinite(parsed)) expiresAt = new Date(parsed).toISOString();
  } else if (Number.isFinite(Number(meta.ttlDays)) && Number(meta.ttlDays) > 0) {
    expiresAt = new Date(now + Math.min(3650, Number(meta.ttlDays)) * 86_400_000).toISOString();
  } else if (category === 'unverified_observation') {
    expiresAt = new Date(now + 1 * 86_400_000).toISOString();
  } else if (category === 'model_inference') {
    expiresAt = new Date(now + 3 * 86_400_000).toISOString();
  } else if (category === 'temporary_task') {
    expiresAt = new Date(now + 7 * 86_400_000).toISOString();
  }
  const links = Array.isArray(meta.links)
    ? meta.links.filter((x) => typeof x === 'string' && x.trim()).slice(0, 10).map((x) => x.trim().slice(0, 80))
    : [];
  const provenance = typeof meta.provenance === 'string' && meta.provenance.trim()
    ? redact(meta.provenance.trim()).slice(0, 160)
    : null;
  const userApproved = isUncertain ? false : (meta.userApproved !== false);
  const correctedAt = typeof meta.correctedAt === 'string' && meta.correctedAt.trim() ? meta.correctedAt : null;
  return {
    type,
    category,
    source,
    confidence,
    importance,
    expiresAt,
    links,
    provenance,
    userApproved,
    ...(correctedAt ? { correctedAt } : {}),
  };
}

export function isMemoryExpired(memory, now = Date.now()) {
  if (!memory?.expiresAt) return false;
  const exp = Date.parse(memory.expiresAt);
  return Number.isFinite(exp) && exp <= now;
}

export function rankMemories(memories = [], query = '', { now = Date.now(), limit = 20 } = {}) {
  const queryTokens = tokenize(query);
  const scored = [];
  for (const m of memories) {
    if (!m || typeof m.text !== 'string') continue;
    if (looksSensitive(m.text) || isMemoryExpired(m, now)) continue;
    const memTokens = tokenize(m.text);
    const matchedTerms = queryTokens.filter((qt) => memTokens.some((mt) => mt.includes(qt) || qt.includes(mt)));
    const relevance = queryTokens.length ? matchedTerms.length / queryTokens.length : 0.25;
    const refTime = Date.parse(m.lastUsedAt || m.updatedAt || m.createdAt || '') || now;
    const ageDays = Math.max(0, (now - refTime) / 86_400_000);
    const recency = 1 / (1 + ageDays / 14);
    const importance = Math.min(10, Math.max(1, Number(m.importance || 5))) / 10;
    const confidence = Math.min(1, Math.max(0.1, Number(m.confidence || 0.9)));
    const score = Number((relevance * 0.5 + recency * 0.25 + importance * 0.15 + confidence * 0.10).toFixed(4));
    scored.push({
      ...m,
      score,
      whyUsed: matchedTerms.length
        ? `Matched query terms (${matchedTerms.join(', ')}) · importance ${Math.round(importance * 10)}/10`
        : `Recent ${m.type || 'fact'} · importance ${Math.round(importance * 10)}/10`,
    });
  }
  scored.sort((a, b) => b.score - a.score || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return scored.slice(0, limit);
}

export function buildMemorySummary(messages = [], { conversationId = '', maxChars = 280 } = {}) {
  const userLines = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && m.role === 'user' && typeof m.text === 'string' && !looksSensitive(m.text))
    .slice(-4)
    .map((m) => redact(m.text, { numbers: true }).replace(/\s+/g, ' ').trim());
  if (!userLines.length) return null;
  const text = `Recent topics: ${userLines.join('; ')}`.slice(0, maxChars);
  if (looksSensitive(text)) return null;
  return {
    text,
    type: 'summary',
    category: 'temporary_task',
    source: 'conversation_summary',
    importance: 4,
    confidence: 0.75,
    provenance: conversationId ? `conversation:${conversationId}` : 'conversation',
    links: conversationId ? [`conversation:${conversationId}`] : [],
  };
}

export function summarizeMemoriesWithProvenance(memories = [], { query = '', now = Date.now(), limit = 10 } = {}) {
  const list = Array.isArray(memories) ? memories : [];
  let excludedSensitive = 0;
  let excludedExpired = 0;
  for (const m of list) {
    if (!m || typeof m.text !== 'string') continue;
    if (looksSensitive(m.text)) excludedSensitive += 1;
    else if (isMemoryExpired(m, now)) excludedExpired += 1;
  }
  const ranked = rankMemories(list, query, { now, limit });
  const memoryIds = ranked.map((m) => m.id).filter(Boolean);
  const sources = [...new Set(ranked.map((m) => m.source || 'user'))];
  const avgConfidence = ranked.length
    ? Number((ranked.reduce((sum, m) => sum + Number(m.confidence ?? 0.9), 0) / ranked.length).toFixed(3))
    : 0;
  const summary = ranked.length
    ? ranked.map((m) => `- [${m.category || m.type || 'fact'}|${m.source || 'user'}] ${m.text}`).join('\n')
    : '';
  return {
    summary,
    memoryIds,
    sources,
    avgConfidence,
    excludedSensitive,
    excludedExpired,
  };
}

