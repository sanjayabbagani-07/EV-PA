import test from 'node:test';
import assert from 'node:assert/strict';
import { looksSensitive, safeMemoryTexts } from '../redact.mjs';

test('memory redaction rejects PINs and short verification codes', () => {
  const sensitive = [
    'My PIN is 1234',
    'Remember my pin: 82',
    'The verification code is 42',
    'My short security code is 907',
    'Use this one-time code: 123456',
  ];

  for (const text of sensitive) assert.equal(looksSensitive(text), true, text);
  assert.deepEqual(safeMemoryTexts([
    ...sensitive.map((text) => ({ text })),
    { text: 'I prefer green tea' },
  ]), ['I prefer green tea']);
});
