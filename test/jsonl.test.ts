// The reader the tests poll a log with (test/fixtures/jsonl.ts), on what it can find while another process writes.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { jsonLines } from './fixtures/jsonl.ts';
import { scratch } from './fixtures/scratch.ts';

test('a log being written gives its complete lines only: none without a file or in an empty one, and not a line still cut', () => {
  const file = join(scratch('ppc-jsonl-'), 'log.jsonl');
  assert.deepEqual(jsonLines(file), []);
  for (const [text, expected] of [
    ['', []],
    ['{"n":', []],
    ['{"n":1}\n', [{ n: 1 }]],
    ['{"n":1}\n{"n":', [{ n: 1 }]],
    ['{"n":1}\n{"n":2}\n', [{ n: 1 }, { n: 2 }]],
  ] as const) {
    writeFileSync(file, text);
    assert.deepEqual(jsonLines(file), expected, JSON.stringify(text));
  }
});

test('a complete line that is not JSON still fails the test that reads it', () => {
  const file = join(scratch('ppc-jsonl-'), 'log.jsonl');
  writeFileSync(file, '{"n":\n');
  assert.throws(() => jsonLines(file), SyntaxError);
});
