// Permission policy. Decisions are made by the engine, never by the model.
//   deny    -> never executed
//   confirm -> executed only after an explicit, single-use user approval
//   allow   -> executed immediately
// Tools that act on pages/apps set scanArgs:true; the fields describing WHAT is being acted on are scanned
// as a backstop in case the model under-labels a consequential action.
import {
  isBacksOutLabel,
  isDangerousShellText,
  isFastFieldNameSafe,
  isPlainSingleLine,
  isRiskyActionText,
  readings,
} from './decider.mjs';

const CONSEQUENTIAL = [
  ['follow', /\b(follow|following|subscribe|join|connect with)\b/i],
  ['send_message', /\b(send|reply|dm|direct message|email|e-mail|text|whatsapp|share with)\b/i],
  ['post', /\b(post|publish|tweet|comment|upload|share)\b/i],
  ['delete', /\b(delete|remove|erase|unfollow|unsubscribe|cancel|clear|discard)\b/i],
  ['purchase', /\b(buy|purchase|pay|checkout|check out|place order|order now|donate|add payment|book now|subscribe)\b/i],
  ['submit_form', /\b(submit|confirm|apply|register|sign up|signup|send application|finish|complete order)\b/i],
  ['change_settings', /\b(settings?|password|privacy|permissions?|account|profile|security|two[- ]factor)\b/i],
];
const CAPTCHA = /\b(captcha|recaptcha|hcaptcha|turnstile|are you (?:a )?human|verify you(?:'| a)?re human)\b/i;
const CREDENTIAL_FIELD = /\b(password|passcode|pin|otp|one[- ]time|verification code|2fa|mfa|cvv|cvc|card number|security code|ssn|social security)\b/i;
const INPUT_ACTION = /\b(type|input|fill|enter|set_text|paste)\b/i;
const DEFAULT_SCAN_FIELDS = ['action', 'intent', 'target', 'label', 'name', 'element', 'description', 'url', 'selector', 'field_target', 'submit_target'];

export function classifyConsequential(text) {
  const s = String(text ?? '');
  for (const r of readings(s)) {
    for (const [category, re] of CONSEQUENTIAL) if (re.test(r)) return category;
  }
  if (!isBacksOutLabel(s) && isRiskyActionText(s)) return 'consequential_action';
  return null;
}

export class TypedLineGuard {
  #buffer = '';
  #maxChars = 4000;

  inspectAndAppend(text, { submit = false } = {}) {
    const chunk = String(text ?? '');
    const combined = (this.#buffer + chunk).slice(-this.#maxChars);
    this.#buffer = submit || !isPlainSingleLine(chunk) ? '' : combined;
    if (isDangerousShellText(combined)) {
      return { ok: false, decision: 'deny', category: 'dangerous_command', reason: 'EV blocked a potentially destructive shell or system command.' };
    }
    return { ok: true };
  }

  reset() {
    this.#buffer = '';
  }
}

export { isFastFieldNameSafe, isPlainSingleLine, isDangerousShellText };

function scanText(args, fields) {
  const parts = [];
  for (const f of fields) if (typeof args?.[f] === 'string') parts.push(args[f]);
  return parts.join(' ');
}

const RANK = { allow: 0, confirm: 1, deny: 2 };
const worse = (a, b) => (RANK[b.decision] > RANK[a.decision] ? b : a);

export function canonicalizeValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) sorted[key] = canonicalizeValue(value[key]);
  }
  return sorted;
}

export function extractActionTarget(toolName, args = {}) {
  const candidate = args?.target ?? args?.app_name ?? args?.url ?? args?.field_target ?? args?.device_id ?? args?.packageName ?? '';
  return String(candidate || toolName || '').trim().slice(0, 200);
}

export async function computeApprovalDigest({ ownerId, taskId, callId, tool, args, target, expiresAt }) {
  const payload = JSON.stringify({
    ownerId: String(ownerId || ''),
    taskId: String(taskId || ''),
    callId: String(callId || ''),
    tool: String(tool || ''),
    args: canonicalizeValue(args ?? {}),
    target: String(target ?? ''),
    expiresAt: Number(expiresAt || 0),
  });
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyApprovalBinding(approval, { ownerId, taskId, callId, tool, args, target, now = Date.now() }) {
  if (!approval || typeof approval !== 'object') return { ok: false, code: 'APPROVAL_NOT_FOUND' };
  if (approval.userId !== ownerId) return { ok: false, code: 'APPROVAL_OWNER_MISMATCH' };
  if (approval.taskId !== taskId || approval.callId !== callId) return { ok: false, code: 'APPROVAL_TASK_MISMATCH' };
  if (approval.tool !== tool) return { ok: false, code: 'APPROVAL_TOOL_MISMATCH' };
  if (now > Number(approval.expiresAt || 0)) return { ok: false, code: 'APPROVAL_EXPIRED' };
  if (approval.digest) {
    const expected = await computeApprovalDigest({
      ownerId,
      taskId,
      callId,
      tool,
      args,
      target: target ?? extractActionTarget(tool, args),
      expiresAt: approval.expiresAt,
    });
    if (expected.length !== approval.digest.length) return { ok: false, code: 'APPROVAL_DIGEST_MISMATCH' };
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ approval.digest.charCodeAt(i);
    if (diff !== 0) return { ok: false, code: 'APPROVAL_DIGEST_MISMATCH' };
  }
  return { ok: true };
}

export function evaluate(tool, args, ctx = {}) {
  const summary = safeSummary(tool, args);
  const target = extractActionTarget(tool?.name, args);
  if (tool.permission === 'deny') return { decision: 'deny', category: 'policy', reason: 'This tool is disabled.', summary, target };
  let verdict = tool.permission === 'confirm'
    ? { decision: 'confirm', category: 'tool_requires_approval', reason: 'This action always needs your approval.', summary, target }
    : { decision: 'allow', category: null, reason: null, summary, target };

  if (tool.scanArgs) {
    const text = scanText(args, tool.scanFields || DEFAULT_SCAN_FIELDS);
    const normalizedReadings = readings(text);
    if (normalizedReadings.some((r) => CAPTCHA.test(r))) {
      return { decision: 'deny', category: 'captcha', reason: 'EV does not attempt to solve or bypass CAPTCHAs. Please complete it yourself.', summary, target };
    }
    const rawTyped = typeof args?.text === 'string' ? args.text : typeof args?.query === 'string' ? args.query : '';
    if (rawTyped && isDangerousShellText(rawTyped)) {
      return { decision: 'deny', category: 'dangerous_command', reason: 'EV blocked a potentially destructive shell or system command.', summary, target };
    }
    if (ctx?.typedLineGuard && rawTyped) {
      const guard = ctx.typedLineGuard.inspectAndAppend(rawTyped, { submit: Boolean(args?.submit) });
      if (!guard.ok) return { decision: 'deny', category: guard.category, reason: guard.reason, summary, target };
    }
    if (INPUT_ACTION.test(String(args?.action ?? tool?.name ?? '')) && normalizedReadings.some((r) => CREDENTIAL_FIELD.test(r))) {
      return { decision: 'deny', category: 'credentials', reason: 'EV never types passwords, one-time codes or card details. Please enter them yourself.', summary, target };
    }
    const cat = classifyConsequential(text);
    if (cat && !tool.deviceConfirms) verdict = worse(verdict, { decision: 'confirm', category: cat, reason: `This looks like a consequential action (${cat.replace('_', ' ')}).`, summary, target });
  }

  if (typeof tool.assess === 'function') {
    try {
      const a = tool.assess(args, ctx);
      if (a && RANK[a.decision] !== undefined) verdict = worse(verdict, { decision: a.decision, category: a.category ?? null, reason: a.reason ?? null, summary, target });
    } catch {
      verdict = worse(verdict, { decision: 'deny', category: 'policy', reason: 'Policy check failed.', summary, target });
    }
  }
  return verdict;
}

function safeSummary(tool, args) {
  try {
    const s = tool.summarize ? tool.summarize(args) : `Run ${tool.name}`;
    return String(s).slice(0, 300);
  } catch { return `Run ${tool.name}`; }
}
