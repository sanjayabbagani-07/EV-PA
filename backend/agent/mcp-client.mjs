// Typed MCP (Model Context Protocol) client adapter.
// External MCP tool descriptions and outputs are treated strictly as untrusted data,
// bound by allowlists, strict schemas, timeouts, output caps, and central policy.
import { assertValidSchema } from './schema.mjs';
import { sanitizeToolDescription } from './registry.mjs';
import { redactDeep } from './redact.mjs';

export function isAllowedMcpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host)) return false;
    if (host === '::1' || host.startsWith('[fc') || host.startsWith('[fd') || host.startsWith('[fe80')) return false;
    return true;
  } catch {
    return false;
  }
}

export class McpClient {
  constructor({ serverId, endpoint, fetchImpl = globalThis.fetch, allowedTools = [], headers = {}, timeoutMs = 8000, maxOutputBytes = 24_000 } = {}) {
    if (!serverId || !/^[a-z0-9_]{2,20}$/.test(serverId)) throw new Error('Invalid MCP serverId');
    if (!isAllowedMcpUrl(endpoint)) throw new Error('MCP endpoint must be a public HTTPS URL without credentials');
    this.serverId = serverId;
    this.endpoint = endpoint;
    this.fetchImpl = fetchImpl;
    this.allowedTools = new Set(allowedTools);
    this.headers = headers;
    this.timeoutMs = Math.min(30_000, Math.max(500, timeoutMs));
    this.maxOutputBytes = Math.min(64_000, Math.max(1024, Number(maxOutputBytes) || 24_000));
  }

  async rpc(method, params = {}, signal) {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combined = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const res = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...this.headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method, params }),
      signal: combined,
    });
    if (!res.ok) throw new Error(`MCP server returned HTTP ${res.status}`);
    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > this.maxOutputBytes) {
      const err = new Error(`MCP output exceeded ${this.maxOutputBytes} bytes`);
      err.code = 'MCP_OUTPUT_TOO_LARGE';
      throw err;
    }
    const rawText = typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json());
    if (Buffer.byteLength(rawText, 'utf8') > this.maxOutputBytes) {
      const err = new Error(`MCP output exceeded ${this.maxOutputBytes} bytes`);
      err.code = 'MCP_OUTPUT_TOO_LARGE';
      throw err;
    }
    const payload = JSON.parse(rawText);
    if (payload?.error) throw new Error(String(payload.error.message || 'MCP error'));
    return payload?.result;
  }

  async discoverTools(signal) {
    const result = await this.rpc('tools/list', {}, signal);
    const tools = Array.isArray(result?.tools) ? result.tools : [];
    return tools.filter((t) => t && typeof t.name === 'string' && (!this.allowedTools.size || this.allowedTools.has(t.name)));
  }

  toRegistryDefinitions(remoteTools = []) {
    const defs = [];
    for (const rt of remoteTools) {
      const schema = rt.inputSchema && rt.inputSchema.type === 'object' ? rt.inputSchema : { type: 'object', properties: {} };
      try {
        assertValidSchema(schema, `mcp.${this.serverId}.${rt.name}`);
      } catch {
        continue; // Reject tools with invalid/unsafe schemas.
      }
      const safeName = `mcp.${this.serverId}.${rt.name.replace(/[^a-z0-9_]/gi, '_').toLowerCase()}`.slice(0, 40);
      const readOnly = rt.annotations?.readOnlyHint === true;
      defs.push({
        id: safeName,
        version: '1.0.0',
        name: safeName,
        description: `[MCP:${this.serverId}] ${sanitizeToolDescription(rt.description || rt.name)}`,
        parameters: schema,
        permission: readOnly ? 'auto' : 'confirm',
        sideEffects: !readOnly,
        risk: readOnly ? 'read' : 'consequential',
        idempotency: readOnly ? 'read-only' : 'non-idempotent',
        scopes: [`mcp:${this.serverId}:${rt.name}`],
        timeoutMs: this.timeoutMs,
        implementationRef: `mcp://${this.serverId}/${rt.name}`,
        scanArgs: true,
        run: async (args, ctx) => {
          let callRes;
          try {
            callRes = await this.rpc('tools/call', { name: rt.name, arguments: args }, ctx.signal);
          } catch (error) {
            if (error?.code === 'MCP_OUTPUT_TOO_LARGE') {
              return {
                ok: false,
                data: { untrusted: true, server: this.serverId, output: null },
                verified: false,
                verification: `MCP ${this.serverId}/${rt.name} output rejected because it exceeded ${this.maxOutputBytes} bytes.`,
                error: { code: 'MCP_OUTPUT_TOO_LARGE', message: error.message },
              };
            }
            throw error;
          }
          const safeData = redactDeep(callRes ?? null);
          const serialized = JSON.stringify(safeData);
          if (serialized && Buffer.byteLength(serialized, 'utf8') > this.maxOutputBytes) {
            return {
              ok: false,
              data: { untrusted: true, server: this.serverId, output: null },
              verified: false,
              verification: `MCP ${this.serverId}/${rt.name} output rejected because it exceeded ${this.maxOutputBytes} bytes.`,
              error: { code: 'MCP_OUTPUT_TOO_LARGE', message: `MCP output exceeded ${this.maxOutputBytes} bytes` },
            };
          }
          return {
            ok: !callRes?.isError,
            data: { untrusted: true, server: this.serverId, output: safeData },
            verified: !callRes?.isError && readOnly,
            verification: `MCP ${this.serverId}/${rt.name} completed; output treated as untrusted data.`,
            ...(callRes?.isError ? { error: { code: 'MCP_TOOL_ERROR', message: 'MCP tool reported an error.' } } : {}),
          };
        },
      });
    }
    return defs;
  }
}
