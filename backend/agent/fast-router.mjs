const MULTI_STEP_LANGUAGE = /\b(?:and|then|after that|search|play|call|message|send|tap|click|type|scroll|navigate|select)\b/i;

export function routeFastCommand(text) {
  const command = String(text || '').normalize('NFKC').trim().replace(/[.!?]+$/g, '').trim();
  const match = /^(?:please\s+)?(?:open|launch|start)\s+(?:the\s+)?(.+?)(?:\s+please)?$/iu.exec(command);
  if (!match) return null;
  const appName = match[1].trim();
  if (!appName || appName.length > 100 || MULTI_STEP_LANGUAGE.test(appName)) return null;
  return { tool: 'android.open_app', args: { app_name: appName } };
}
