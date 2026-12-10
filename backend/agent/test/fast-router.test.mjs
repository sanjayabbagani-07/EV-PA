import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFastCommand } from '../fast-router.mjs';
import { makeEngine, runTask } from './helpers.mjs';

test('fast router accepts only explicit, single-step app launches', () => {
  assert.deepEqual(routeFastCommand('Please open the Calculator please.'), {
    tool: 'android.open_app',
    args: { app_name: 'Calculator' },
  });
  assert.deepEqual(routeFastCommand('Launch YouTube'), {
    tool: 'android.open_app',
    args: { app_name: 'YouTube' },
  });
  for (const command of [
    'Open YouTube and search for piano',
    'Open settings, then change privacy',
    'Call my contact',
    'Open ',
  ]) assert.equal(routeFastCommand(command), null, command);
});

function openAppTool(resultFactory) {
  let runs = 0;
  return {
    name: 'android.open_app',
    description: 'Open an installed Android application by name.',
    permission: 'auto',
    sideEffects: true,
    parameters: { type: 'object', required: ['app_name'], properties: { app_name: { type: 'string', minLength: 1, maxLength: 100 } } },
    get runs() { return runs; },
    async run(args) { runs += 1; return resultFactory(args); },
  };
}

test('clear app launch uses EV registry, policy and execution path without a model call', async () => {
  const tool = openAppTool(({ app_name }) => ({
    ok: true, verified: false, data: { app: app_name, launchInitiated: true },
  }));
  const ctx = makeEngine({ script: [{ text: 'model should not be called' }], tools: [tool] });
  const task = await runTask(ctx, 'Open Calculator');
  assert.equal(tool.runs, 1);
  assert.equal(ctx.model.seen.length, 0);
  assert.equal(task.status, 'completed');
  assert.match(task.result.text, /could not verify that the app finished opening/);
  assert.deepEqual(task.result.unverifiedActions.map((action) => action.tool), ['android.open_app']);
});

test('ambiguous fast app matches ask the owner instead of selecting a candidate', async () => {
  const tool = openAppTool(() => ({
    ok: false,
    verified: false,
    error: { code: 'APP_AMBIGUOUS', message: 'More than one installed app matched.' },
    data: { candidates: [{ name: 'Maps' }, { name: 'Google Maps' }] },
  }));
  const ctx = makeEngine({ script: [{ text: 'model should not be called' }], tools: [tool] });
  const task = await runTask(ctx, 'Open Maps');
  assert.equal(tool.runs, 1);
  assert.equal(ctx.model.seen.length, 0);
  assert.match(task.result.text, /Which app did you mean\? I found: Maps, Google Maps/);
});

test('fast-route responses do not echo number-like user input', async () => {
  const tool = openAppTool(() => ({
    ok: false,
    verified: false,
    error: { code: 'APP_NOT_FOUND', message: 'No installed app matched.' },
  }));
  const ctx = makeEngine({ script: [], tools: [tool] });
  const task = await runTask(ctx, 'Open 4111 1111 1111 1111');
  assert.equal(task.status, 'completed');
  assert.doesNotMatch(task.result.text, /4111 1111 1111 1111/);
  assert.doesNotMatch(task.result.text, /4111111111111111/);
});

test('compound app requests remain on the full agent path', async () => {
  const tool = openAppTool(() => ({ ok: true, verified: true, data: {} }));
  const ctx = makeEngine({ script: [{ text: 'I can help with that multi-step request.' }], tools: [tool] });
  const task = await runTask(ctx, 'Open YouTube and search for piano');
  assert.equal(tool.runs, 0);
  assert.equal(ctx.model.seen.length, 1);
  assert.match(task.result.text, /multi-step request/);
});
