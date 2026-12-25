// Wires registry + store + engine + HTTP API. Runtime-neutral: used by backend/server.js (Node) today and
// by a Cloudflare Worker wrapper later. Pass env explicitly; nothing reads process.env in here.
import { ToolRegistry } from './registry.mjs';
import { InMemoryStore } from './store.mjs';
import { PostgresStore } from './postgres-store.mjs';
import { AgentEngine } from './engine.mjs';
import { AdapterHub } from './adapters.mjs';
import { createAgentApi } from './http.mjs';
import { BUILTIN_TOOLS } from './tools/builtin.mjs';
import { ANDROID_TOOLS, EXTENDED_ANDROID_TOOLS } from './tools/android.mjs';
import { browserReadPageTool, createSafeBrowserAdapter } from './tools/browser.mjs';
import { youtubeWorkflowTool } from './tools/youtube.mjs';
import { buildUnifiedSkillTools } from './skills-adapter.mjs';
import { McpClient } from './mcp-client.mjs';

function parseMcpConfigs(raw) {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createAgentRuntime({
  env = {}, fetchImpl = globalThis.fetch, store, registry = new ToolRegistry(),
  adapters = new AdapterHub(), config = {}, logger = console, waitUntil, now, generate, sleep, getConnectors,
} = {}) {
  store ??= new InMemoryStore(now ? { now } : undefined);
  for (const t of [...BUILTIN_TOOLS, ...ANDROID_TOOLS, ...EXTENDED_ANDROID_TOOLS, browserReadPageTool, youtubeWorkflowTool, ...buildUnifiedSkillTools()]) {
    if (!registry.has(t.name)) registry.register(t);
  }
  if (env.EV_SAFE_BROWSER === 'true' && !adapters.has('browser')) {
    adapters.register('browser', createSafeBrowserAdapter({ fetchImpl }));
  }
  if (!adapters.has('android')) {
    adapters.register('android', {
      status: () => ({
        state: store.hasConnectedDevice?.('owner') ? 'connected' : 'not_configured',
        mode: 'device_polling_accessibility',
      }),
      execute: async () => ({
        ok: false,
        error: { code: 'USE_ANDROID_TOOLS', message: 'Android actions dispatch through registered android.* tools.' },
        verified: false,
      }),
    });
  }

  const mcpClients = [];
  for (const cfg of parseMcpConfigs(env.EV_MCP_SERVERS)) {
    try {
      mcpClients.push(new McpClient({
        serverId: cfg.serverId,
        endpoint: cfg.endpoint,
        allowedTools: Array.isArray(cfg.allowedTools) ? cfg.allowedTools : [],
        headers: cfg.headers && typeof cfg.headers === 'object' ? cfg.headers : {},
        timeoutMs: Number(cfg.timeoutMs) || 8000,
        fetchImpl,
      }));
    } catch (e) {
      logger.warn?.('[mcp] skipped invalid MCP server config:', String(e?.message || e).slice(0, 120));
    }
  }

  const mcpManager = {
    list() {
      return mcpClients.map((c) => ({
        serverId: c.serverId,
        endpoint: c.endpoint,
        allowedTools: [...c.allowedTools],
        registeredTools: registry.names().filter((n) => n.startsWith(`mcp.${c.serverId}.`)),
      }));
    },
    async refreshAll(signal) {
      const results = [];
      for (const client of mcpClients) {
        try {
          const remoteTools = await client.discoverTools(signal);
          const defs = client.toRegistryDefinitions(remoteTools);
          for (const def of defs) {
            if (!registry.has(def.name)) registry.register(def);
          }
          results.push({ serverId: client.serverId, ok: true, count: defs.length });
        } catch (e) {
          results.push({ serverId: client.serverId, ok: false, error: String(e?.message || e).slice(0, 160) });
        }
      }
      return results;
    },
  };

  const engine = new AgentEngine({
    registry, store, fetchImpl, config, logger, getConnectors,
    ...(now ? { now } : {}), ...(generate ? { generate } : {}), ...(sleep ? { sleep } : {}),
    env: {
      GEMINI_API_KEY: env.GEMINI_API_KEY,
      GEMINI_MODEL: env.GEMINI_MODEL,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
      OPENROUTER_MODEL: env.OPENROUTER_MODEL,
      OPENROUTER_BASE_URL: env.OPENROUTER_BASE_URL,
      GROQ_API_KEY: env.GROQ_API_KEY,
      GROQ_MODEL: env.GROQ_MODEL,
      DEEPSEEK_API_KEY: env.DEEPSEEK_API_KEY,
      DEEPSEEK_MODEL: env.DEEPSEEK_MODEL,
      DEEPSEEK_BASE_URL: env.DEEPSEEK_BASE_URL,
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
      ANTHROPIC_MODEL: env.ANTHROPIC_MODEL,
    },
    toolEnv: { TAVILY_API_KEY: env.TAVILY_API_KEY },
  });
  const api = createAgentApi({ engine, store, registry, adapters, mcpManager, env, fetchImpl, waitUntil, ...(now ? { now } : {}) });
  return { engine, store, registry, adapters, mcpManager, api };
}

export { ToolRegistry, InMemoryStore, PostgresStore, AgentEngine, AdapterHub, createAgentApi, BUILTIN_TOOLS, ANDROID_TOOLS, EXTENDED_ANDROID_TOOLS };
