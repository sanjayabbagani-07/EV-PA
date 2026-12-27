// Opt-in notification context handler with strict OTP/auth/payment redaction and untrusted isolation.
import { redact } from './redact.mjs';

const OTP_PATTERN = /\b(?:otp|one[- ]time(?:\s+pass(?:word|code))?|verification\s+code|security\s+code|auth(?:entication)?\s+code|2fa|mfa|pin)\b[\s:is#-]*\d{3,8}/gi;
const STANDALONE_OTP_PATTERN = /\b\d{4,8}\b(?=\s*(?:is your|for|to verify|expires|code|otp))/gi;
const PAYMENT_PATTERN = /\b(?:rs\.?|inr|usd|\$|€|£)\s*[\d,]+(?:\.\d{1,2})?|\b(?:debited|credited|upi|cvv|card\s+ending|a\/c|acct|account\s+no)\b[^.\n]{0,40}/gi;
const PASSWORD_PATTERN = /\b(?:password|passcode|passwd|secret(?:[-_ ]?key)?|api[-_ ]?key|access[-_ ]?token)\s*(?:is|:|=)\s*\S+|\bbearer\s+\S+/gi;

export function redactNotificationText(text) {
  let out = redact(String(text || ''), { numbers: true });
  out = out.replace(PASSWORD_PATTERN, '[redacted-secret]');
  out = out.replace(OTP_PATTERN, '[redacted-otp]');
  out = out.replace(STANDALONE_OTP_PATTERN, '[redacted-code]');
  out = out.replace(PAYMENT_PATTERN, '[redacted-payment]');
  return out.trim().slice(0, 300);
}

export function sanitizeNotificationInput(input = {}, now = Date.now()) {
  const title = redactNotificationText(input.title || '');
  const body = redactNotificationText(input.body || '');
  const app = String(input.app || '').replace(/[^\w.\- ]/g, '').trim().slice(0, 80);
  if (!title && !body) return null;
  return {
    id: crypto.randomUUID(),
    app: app || 'unknown',
    title,
    body,
    untrusted: true,
    receivedAt: new Date(now).toISOString(),
  };
}
