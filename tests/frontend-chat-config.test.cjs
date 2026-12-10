const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'frontend', 'script.js'), 'utf8');
const storage = fs.readFileSync(path.join(root, 'frontend', 'conversation-storage.js'), 'utf8');

assert.doesNotMatch(html, /gemini-api-settings|gemini-api-key|Google AI Studio key/i);
assert.match(script, /const BACKEND_CHAT_URL = `\$\{EV_BACKEND_BASE\}\/api\/chat`;/);
assert.match(script, /fetch\(BACKEND_CHAT_URL,/);
assert.doesNotMatch(script, /localStorage\.(?:getItem|setItem|removeItem)\([^)]*ev_api_key/);
assert.match(html, /conversation-storage\.js/);
assert.match(storage, /version: 1, messages/);
assert.match(storage, /function deleteCurrentConversation/);
const startupLoader = script.slice(script.indexOf('function loadSavedChat'), script.indexOf('async function askGemini'));
assert.doesNotMatch(startupLoader, /deleteCurrentConversation|removeItem/);
assert.match(script, /deleteCurrentConversation/);
assert.match(storage, /version: 1, conversations/);
assert.match(script, /crypto\.randomUUID/);
assert.match(script, /Authorization.*androidOwnerToken/);
assert.match(html, /containment-hud\.css/);
assert.match(html, /data-hud-target="activity"/);
assert.match(html, /data-hud-target="memory"/);
assert.match(html, /data-hud-target="routines"/);
assert.match(html, /data-hud-target="devices"/);
assert.match(html, /data-hud-target="settings"/);
assert.match(html, /id="agent-provider-status"/);
assert.match(html, /id="agent-task-history"/);
assert.match(html, /id="ev-routine-form"/);
assert.match(html, /id="ev-onboarding"/);
assert.match(html, /id="ev-agent-task-preview"/);
assert.match(script, /async function loadAgentProviderStatus/);
assert.match(script, /async function loadAgentTaskHistory/);
assert.match(script, /async function loadAgentRoutines/);
assert.match(script, /androidAgentRequest\("\/routines"/);
assert.ok(script.includes('`/routines/${encodeURIComponent(routine.id)}/${action}`'));
assert.match(script, /action === "delete" \? "DELETE" : "POST"/);
assert.match(script, /consequential actions still wait for approval/i);
assert.match(script, /\/tasks\/\$\{encodeURIComponent\(task\.id\)\}\/cancel/);
const domReadyStart = script.indexOf('document.addEventListener("DOMContentLoaded", () => {');
const taskRunnerStart = script.indexOf('async function runMainAgentTask');
const domReadyEnd = script.lastIndexOf('\n});');
assert.ok(taskRunnerStart > domReadyStart && taskRunnerStart < domReadyEnd,
    'agent task UI must stay inside the DOM-ready closure that owns its session and UI state');
assert.match(script.slice(taskRunnerStart, script.indexOf('\n    function setAndroidDeviceStatus', taskRunnerStart)),
    /androidOwnerToken/);
