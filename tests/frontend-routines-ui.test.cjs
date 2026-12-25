const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'script.js'), 'utf8');

test('saved-routines panel exists in the settings UI', () => {
  for (const id of ['routine-title', 'routine-steps', 'routine-save', 'routine-list']) {
    assert.match(html, new RegExp(`id="${id}"`), `index.html is missing #${id}`);
  }
});

test('frontend lists, creates, runs and deletes routines through the agent API', () => {
  assert.match(script, /androidAgentRequest\("\/routines", \{ token: androidOwnerToken \}\)/);
  assert.match(script, /androidAgentRequest\("\/routines", \{\s*method: "POST"/);
  assert.match(script, /\/routines\/\$\{encodeURIComponent\(r\.id\)\}\/run/);
  assert.match(script, /\/routines\/\$\{encodeURIComponent\(r\.id\)\}`, \{ method: "DELETE"/);
});

test('routine rows are built with textContent, not innerHTML', () => {
  const start = script.indexOf('if (routineList) {');
  const block = script.slice(start, start + 2500);
  assert.doesNotMatch(block, /innerHTML/);
});
