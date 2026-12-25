// Safe read-only web/browser capability.
// Enforces HTTPS-only, SSRF private/loopback IP blocking, redirect checks, no arbitrary JS execution,
// no credential scraping, and strict untrusted_data isolation.
import { ToolError } from '../errors.mjs';
import { redact } from '../redact.mjs';

const MAX_HTML_BYTES = 128_000;
const MAX_TEXT_CHARS = 4_000;

export function validateSafePublicUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'Malformed URL.' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'Only HTTPS URLs are permitted.' };
  if (u.username || u.password) return { ok: false, reason: 'Embedded URL credentials are not allowed.' };
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal') {
    return { ok: false, reason: 'Private or local hostnames are blocked.' };
  }
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host)) {
    return { ok: false, reason: 'Private or loopback IPv4 addresses are blocked.' };
  }
  if (host === '::1' || host === '[::1]' || host.startsWith('[fc') || host.startsWith('[fd') || host.startsWith('[fe80')) {
    return { ok: false, reason: 'Private or loopback IPv6 addresses are blocked.' };
  }
  return { ok: true, url: u.toString() };
}

export function extractSafePageText(html) {
  const s = String(html || '').slice(0, MAX_HTML_BYTES);
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(s);
  const title = titleMatch ? redact(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 200) : '';
  const stripped = s
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    title,
    text: redact(stripped, { numbers: true }).slice(0, MAX_TEXT_CHARS),
  };
}

export async function readSafeWebPage(rawUrl, { fetchImpl = globalThis.fetch, signal, allowedHosts = null } = {}) {
  const check = validateSafePublicUrl(rawUrl);
  if (!check.ok) throw new ToolError('UNSAFE_URL', check.reason);
  let current = check.url;
  if (Array.isArray(allowedHosts) && allowedHosts.length) {
    const host = new URL(current).hostname.toLowerCase();
    if (!allowedHosts.some((h) => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`))) {
      throw new ToolError('HOST_NOT_ALLOWED', 'Destination host is outside the approved allowlist.');
    }
  }

  for (let hops = 0; hops < 4; hops++) {
    let res;
    try {
      res = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'text/html, text/plain;q=0.9', 'User-Agent': 'EV-SafeReader/1.0' },
        signal,
      });
    } catch (e) {
      if (signal?.aborted) throw new ToolError('CANCELLED', 'Cancelled.');
      throw new ToolError('BROWSER_FETCH_FAILED', 'Could not fetch the requested page.', { retryable: true });
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location');
      if (!loc) throw new ToolError('BROWSER_REDIRECT_INVALID', 'Redirect had no destination.');
      const resolved = new URL(loc, current).toString();
      const redirCheck = validateSafePublicUrl(resolved);
      if (!redirCheck.ok) throw new ToolError('UNSAFE_REDIRECT', redirCheck.reason);
      if (Array.isArray(allowedHosts) && allowedHosts.length) {
        const nextHost = new URL(resolved).hostname.toLowerCase();
        if (!allowedHosts.some((h) => nextHost === h.toLowerCase() || nextHost.endsWith(`.${h.toLowerCase()}`))) {
          throw new ToolError('CROSS_ORIGIN_BLOCKED', 'Redirect left the approved host allowlist.');
        }
      }
      current = resolved;
      continue;
    }

    if (!res.ok) {
      throw new ToolError('BROWSER_HTTP_ERROR', `Page returned HTTP ${res.status}.`, { retryable: res.status >= 500 });
    }
    const contentType = String(res.headers?.get?.('content-type') || 'text/html').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      throw new ToolError('UNSUPPORTED_CONTENT_TYPE', 'Downloads and binary files are blocked in read-only browser mode.');
    }
    const body = await res.text();
    const extracted = extractSafePageText(body);
    return {
      url: current,
      title: extracted.title,
      text: extracted.text,
      untrusted: true,
    };
  }
  throw new ToolError('TOO_MANY_REDIRECTS', 'Too many redirects.');
}

export const browserReadPageTool = {
  id: 'browser.read_page',
  version: '1.0.0',
  name: 'browser.read_page',
  description: 'Fetch and summarize plain text from a safe public HTTPS page (read-only; blocks downloads, forms, private IPs, and JS execution).',
  permission: 'auto',
  sideEffects: false,
  risk: 'read',
  idempotency: 'read-only',
  scopes: ['browser:read'],
  timeoutMs: 10_000,
  implementationRef: 'backend/agent/tools/browser.mjs',
  scanArgs: true,
  parameters: {
    type: 'object',
    required: ['url'],
    properties: {
      url: { type: 'string', minLength: 8, maxLength: 2048, description: 'Public HTTPS URL to read.' },
    },
  },
  async run({ url }, ctx) {
    const page = await readSafeWebPage(url, { fetchImpl: ctx.fetch, signal: ctx.signal, allowedHosts: ctx.allowedBrowserHosts });
    return {
      ok: true,
      data: page,
      verified: true,
      verification: 'Fetched read-only HTTPS page content safely; treated as untrusted data.',
    };
  },
};

export function createSafeBrowserAdapter({ fetchImpl = globalThis.fetch } = {}) {
  return {
    status: () => ({ state: 'connected', mode: 'read_only_http' }),
    async execute(command, ctx) {
      if (command?.action !== 'read_page') {
        return { ok: false, error: { code: 'BROWSER_ACTION_BLOCKED', message: 'Only read-only page inspection is permitted.' }, verified: false };
      }
      const data = await readSafeWebPage(command.url, { fetchImpl: ctx?.fetch || fetchImpl, signal: ctx?.signal });
      return { ok: true, data, verified: true, verification: 'Read-only browser adapter fetched HTTPS page.' };
    },
  };
}
