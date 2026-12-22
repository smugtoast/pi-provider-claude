import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fingerprints, fingerprint } from '../../src/provider/history.ts';

const conversation = (): any[] => [
  { role: 'user', content: 'hi', timestamp: 1 },
  { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'toolCall', id: 't1', name: 'read', arguments: { path: 'a', nested: { list: [1, 2] } } }], stopReason: 'toolUse' },
  { role: 'toolResult', toolCallId: 't1', toolName: 'read', content: [{ type: 'text', text: 'x'.repeat(100) }], isError: false },
  { role: 'assistant', content: [{ type: 'text', text: 'done' }], stopReason: 'stop', usage: { input: 1 } },
];

/** Every way a message can come to say something else, or the same thing differently. */
const changes: Array<[string, (m: any[]) => any[] | void]> = [
  ['nothing', () => {}],
  ['user text', (m) => { m[0].content = 'ho'; }],
  ['user text to blocks', (m) => { m[0].content = [{ type: 'text', text: 'hi' }]; }],
  ['a deep argument', (m) => { m[1].content[1].arguments.nested.list[1] = 3; }],
  ['an argument added', (m) => { m[1].content[1].arguments.more = true; }],
  ['an argument removed', (m) => { delete m[1].content[1].arguments.path; }],
  ['an argument renamed', (m) => { const a = m[1].content[1].arguments; a.file = a.path; delete a.path; }],
  ['an argument set to undefined', (m) => { m[1].content[1].arguments.path = undefined; }],
  ['a number to a string', (m) => { m[1].content[1].arguments.nested.list[0] = '1'; }],
  ['an array to an object', (m) => { m[1].content[1].arguments.nested.list = { 0: 1, 1: 2 }; }],
  ['a value with toJSON', (m) => { m[1].content[1].arguments.path = { toJSON: () => 'b' }; }],
  ['a Date', (m) => { m[1].content[1].arguments.path = new Date(0); }],
  ['key order', (m) => { m[1].content[1].arguments = { nested: { list: [1, 2] }, path: 'a' }; }],
  ['an array element added', (m) => { m[1].content[1].arguments.nested.list.push(3); }],
  ['a block added', (m) => { m[1].content.push({ type: 'text', text: 'more' }); }],
  ['a block removed', (m) => { m[1].content.shift(); }],
  ['tool call id', (m) => { m[2].toolCallId = 't2'; }],
  ['tool result text', (m) => { m[2].content[0].text = `${'x'.repeat(99)}y`; }],
  ['tool error', (m) => { m[2].isError = true; }],
  ['answer failed', (m) => { m[3].stopReason = 'error'; }],
  ['role', (m) => { m[0].role = 'system'; }],
  ['one fewer', (m) => m.slice(0, -1)],
  ['one more', (m) => [...m, { role: 'user', content: 'again' }]],
  ['the first gone', (m) => m.slice(1)],
];

test('Fingerprints gives what fingerprint gives, whatever changed since the last call, in new objects or in the same ones', () => {
  for (const [name, change] of changes) {
    for (const inPlace of [false, true]) {
      const memo = new Fingerprints();
      let messages = conversation();
      assert.deepEqual(memo.of(messages), messages.map(fingerprint), name);
      if (!inPlace) messages = structuredClone(messages);
      messages = change(messages) ?? messages;
      assert.deepEqual(memo.of(messages), messages.map(fingerprint), `${name}, ${inPlace ? 'same' : 'new'} objects`);
      assert.deepEqual(memo.of(messages), messages.map(fingerprint), `${name}, asked twice`);
    }
  }
});

test('Fingerprints writes out only the messages that changed: none for the same conversation in new objects, one for a new message', (t) => {
  const memo = new Fingerprints();
  // `fingerprint` writes every text it reads with JSON.stringify, so the texts it was given are the messages written out.
  const written: unknown[] = [];
  const stringify = JSON.stringify;
  t.mock.method(JSON, 'stringify', (...args: Parameters<typeof stringify>) => { written.push(args[0]); return stringify(...args); });
  memo.of(conversation());
  assert.ok(written.includes('hi') && written.includes('done'), 'the first time all of them');
  written.length = 0;
  memo.of(conversation());
  assert.equal(written.length, 0, 'the same conversation');
  memo.of([...conversation(), { role: 'user', content: 'again' }]);
  assert.ok(written.includes('again') && !written.includes('hi') && !written.includes('done'), 'only the new message');
});
