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
const domReadyStart = script.indexOf('document.addEventListener("DOMContentLoaded", () => {');
const taskRunnerStart = script.indexOf('async function runMainAgentTask');
const domReadyEnd = script.lastIndexOf('\n});');
assert.ok(taskRunnerStart > domReadyStart && taskRunnerStart < domReadyEnd,
    'agent task UI must stay inside the DOM-ready closure that owns its session and UI state');
assert.match(script.slice(taskRunnerStart, script.indexOf('\n    function setAndroidDeviceStatus', taskRunnerStart)),
    /androidOwnerToken/);
