// Adapts EV's existing CommonJS skills and local utilities (backend/skills.js, backend/zapia-skills.js,
// backend/ai-launch-updates.js, backend/youtube-analytics.js, backend/everyday-tools.js) into
// normalized typed ToolDefinitions inside the single ToolRegistry & policy pipeline.
import { createRequire } from 'node:module';
import { redact } from './redact.mjs';

const require = createRequire(import.meta.url);
const SKILLS = require('../skills.js');
const { handleSkill } = require('../zapia-skills.js');
const { SOURCES: AI_LAUNCH_SOURCES } = require('../ai-launch-updates.js');
const { buildDailyYouTubeAnalytics } = require('../youtube-analytics.js');
const { runLocalTool } = require('../everyday-tools.js');

function stripXml(value = '') {
  return String(value)
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function xmlTag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? stripXml(m[1]) : '';
}

function parseRssEntries(xml, source) {
  return [...String(xml || '').matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi)]
    .map(([, , body]) => {
      const link = (body.match(/<link[^>]+href=["']([^"']+)["']/i) || [])[1] || xmlTag(body, 'link') || xmlTag(body, 'guid');
      const date = xmlTag(body, 'pubDate') || xmlTag(body, 'published') || xmlTag(body, 'updated');
      return { source, title: redact(xmlTag(body, 'title')).slice(0, 180), link, date };
    })
    .filter((item) => item.title && item.link && /^https:\/\//i.test(item.link));
}

export function buildUnifiedSkillTools() {
  const connectorSpecs = [
    {
      skillKey: 'dayOrganizer',
      name: 'skill.day_organizer',
      scopes: ['calendar:read', 'tasks:read', 'email:read'],
      risk: 'read',
      permission: 'auto',
      description: 'Prepare a day organizer plan only when Calendar, Tasks, and Email providers are connected.',
    },
    {
      skillKey: 'stayInTouch',
      name: 'skill.stay_in_touch',
      scopes: ['contacts:read', 'email:read', 'whatsapp:read'],
      risk: 'read',
      permission: 'auto',
      description: 'Prepare follow-up suggestions only when Contacts, Email, or WhatsApp providers are connected.',
    },
    {
      skillKey: 'unavailableTimeReplyDrafts',
      name: 'skill.unavailable_reply_drafts',
      scopes: ['calendar:read', 'email:read'],
      risk: 'read',
      permission: 'auto',
      description: 'Draft unavailable-time replies without sending when Calendar and Email are connected.',
    },
    {
      skillKey: 'whatsappAudioTranscription',
      name: 'skill.whatsapp_audio_transcription',
      scopes: ['whatsapp:read'],
      risk: 'read',
      permission: 'auto',
      description: 'Summarize or transcribe WhatsApp voice notes only when the WhatsApp media provider is connected.',
    },
  ];

  const connectorTools = connectorSpecs.map((spec) => {
    const meta = SKILLS[spec.skillKey] || {};
    return {
      id: spec.name,
      version: '1.0.0',
      name: spec.name,
      description: spec.description,
      permission: spec.permission,
      sideEffects: false,
      risk: spec.risk,
      idempotency: 'read-only',
      scopes: spec.scopes,
      timeoutMs: 5000,
      implementationRef: `backend/zapia-skills.js#${spec.skillKey}`,
      parameters: { type: 'object', properties: {} },
      available: (ctx) => {
        const connected = ctx.connectors || {};
        const reqs = meta.requiredProviders || [];
        if (!reqs.length) return true;
        const missing = reqs.filter((p) => connected[p] !== true);
        return missing.length ? `Required providers not connected: ${missing.join(', ')}.` : true;
      },
      async run() {
        const res = handleSkill(spec.skillKey);
        if (!res) return { ok: false, error: { code: 'SKILL_NOT_FOUND', message: 'Skill handler missing.' } };
        return { ok: true, data: res, verified: true, verification: 'Evaluated skill readiness honestly without external mutation.' };
      },
    };
  });

  const aiLaunchUpdatesTool = {
    id: 'skill.daily_ai_launch_updates',
    version: '1.0.0',
    name: 'skill.daily_ai_launch_updates',
    description: 'Collect recent public AI release updates from official RSS feeds (read-only; never sends messages).',
    permission: 'auto',
    sideEffects: false,
    risk: 'read',
    idempotency: 'read-only',
    scopes: ['web:read'],
    timeoutMs: 12_000,
    implementationRef: 'backend/ai-launch-updates.js#collectPublicLaunches',
    parameters: {
      type: 'object',
      properties: {
        hoursBack: { type: 'integer', minimum: 1, maximum: 168, default: 24, description: 'How many hours back to collect updates (1-168).' },
        limit: { type: 'integer', minimum: 1, maximum: 12, default: 8, description: 'Maximum updates to return (1-12).' },
      },
    },
    async run({ hoursBack = 24, limit = 8 }, ctx) {
      const nowMs = typeof ctx.now === 'function' ? ctx.now() : Date.now();
      const sinceMs = nowMs - hoursBack * 3_600_000;
      const items = [];
      let reachableSources = 0;
      for (const [source, url] of AI_LAUNCH_SOURCES) {
        try {
          const res = await ctx.fetch(url, {
            headers: { 'user-agent': 'EV-public-launch-collector/1.0' },
            signal: ctx.signal,
          });
          if (!res?.ok) continue;
          reachableSources += 1;
          for (const entry of parseRssEntries(await res.text(), source)) {
            const ts = Date.parse(entry.date);
            if (Number.isFinite(ts) && ts >= sinceMs) {
              items.push({ ...entry, date: new Date(ts).toISOString() });
            }
          }
        } catch {
          if (ctx.signal?.aborted) {
            return { ok: false, error: { code: 'CANCELLED', message: 'AI launch feed collection was cancelled.' }, verified: false };
          }
        }
      }
      if (reachableSources === 0) {
        return {
          ok: false,
          error: { code: 'FEEDS_UNAVAILABLE', message: 'Could not reach public AI launch feeds right now.', retryable: true },
          verified: false,
        };
      }
      const seen = new Set();
      const deduped = items
        .filter((i) => { if (seen.has(i.link)) return false; seen.add(i.link); return true; })
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, limit);
      return {
        ok: true,
        verified: true,
        verification: `Collected ${deduped.length} public AI launch update(s) from ${reachableSources} reachable feed(s).`,
        data: { untrusted: true, reachableSources, items: deduped },
      };
    },
  };

  const youtubeAnalyticsTool = {
    id: 'skill.youtube_channel_analytics',
    version: '1.0.0',
    name: 'skill.youtube_channel_analytics',
    description: 'Fetch public YouTube channel analytics for EV Telugu without OAuth; reports unavailable honestly if YouTube cannot be reached.',
    permission: 'auto',
    sideEffects: false,
    risk: 'read',
    idempotency: 'read-only',
    scopes: ['youtube:read'],
    timeoutMs: 12_000,
    implementationRef: 'backend/youtube-analytics.js#buildDailyYouTubeAnalytics',
    parameters: { type: 'object', properties: {} },
    async run(_args, ctx) {
      try {
        const report = await buildDailyYouTubeAnalytics({ now: typeof ctx.now === 'function' ? ctx.now() : Date.now() });
        if (!report || report.ok === false) {
          return {
            ok: false,
            error: { code: 'ANALYTICS_UNAVAILABLE', message: report?.message || 'YouTube public analytics are unavailable.', retryable: true },
            verified: false,
          };
        }
        return {
          ok: true,
          verified: true,
          verification: 'Fetched public YouTube channel metrics from live channel data.',
          data: { untrusted: true, report },
        };
      } catch {
        return {
          ok: false,
          error: { code: 'ANALYTICS_UNAVAILABLE', message: 'YouTube public analytics could not be retrieved right now.', retryable: true },
          verified: false,
        };
      }
    },
  };

  const everydayUtilityTool = {
    id: 'skill.everyday_utility',
    version: '1.0.0',
    name: 'skill.everyday_utility',
    description: 'Run safe local everyday utilities (roll dice, flip coin, tell a joke, share a motivational quote, or prepare a countdown timer duration).',
    permission: 'auto',
    sideEffects: false,
    risk: 'read',
    idempotency: 'read-only',
    scopes: ['utility:local'],
    timeoutMs: 2000,
    implementationRef: 'backend/everyday-tools.js#runLocalTool',
    parameters: {
      type: 'object',
      required: ['kind'],
      properties: {
        kind: { type: 'string', enum: ['dice', 'coin', 'joke', 'motivation', 'timer'], description: 'Local utility to execute.' },
        durationText: { type: 'string', maxLength: 60, description: 'Optional duration phrase for timer, e.g. "5 minutes".' },
      },
    },
    async run({ kind, durationText = '' }) {
      const toolKey = kind === 'coin' ? 'dice' : kind;
      const inputText = kind === 'coin' ? 'flip a coin' : (kind === 'timer' ? (durationText || '1 minute') : kind);
      const res = runLocalTool(toolKey, inputText);
      if (!res || !res.executed) {
        return { ok: false, error: { code: 'UTILITY_FAILED', message: 'Everyday utility could not run.' }, verified: false };
      }
      return {
        ok: true,
        verified: true,
        verification: `Executed local everyday utility (${kind}).`,
        data: { kind, message: res.message, ...(res.seconds ? { seconds: res.seconds } : {}) },
      };
    },
  };

  return [...connectorTools, aiLaunchUpdatesTool, youtubeAnalyticsTool, everydayUtilityTool];
}
