// Opus 5.6 and Sonnet 5.6 bind each thinking block to the system prompt, tools and messages before it: a request that sends one
// back after any of them changed is a 400 ("bound to a different conversation"). The extension can change them (a system prompt
// that changes, a history rebuilt without Claude Code's notes) and relies on Claude Code to ask again without the
// thinking. The mock checks the binding as the API documents it: each signature is a digest of what came before its block.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { normalizeContext, type AssistantMessage, type Message } from '@earendil-works/pi-ai';
import { claudeModel } from '../../src/models.ts';
import { canonical } from '../../src/provider/history.ts';
import { openClaudeService, type ClaudeService } from '../../src/provider/provider.ts';
import { fakeInstall, pinnedBinary, sealNetwork } from './claude.ts';
import { startMockApi, uncached, type MockApi } from './mock-api.ts';

const MODEL = claudeModel('claude-opus-5-6')!;
const SYSTEM = 'You are pi, a coding agent. BINDING-SYSTEM-MARKER';
const TOOL = { name: 'read_note', description: 'Read a note by name.', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } };

let api: MockApi;
let binary: string;
const roots: string[] = [];
const services: ClaudeService[] = [];
/** What each request had: its signed thinking blocks, how many of them were bound to something else, and the status it got. */
let seen: Array<{ signed: number; unbound: number; status: number }> = [];
let summary = 'A summary.';

const blocksOf = (content: any): any[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : content);
/** The signature of a block that follows `messages` in a request with this system prompt and these tools. */
function signature(body: any, messages: any[]): string {
  // The summary is not part of what is signed.
  const prior = messages.flatMap((m) => blocksOf(m.content).map((b) => [m.role, b.type === 'thinking' ? b.signature : b]));
  return `SIG-${createHash('sha256').update(canonical(uncached([body.system, body.tools ?? [], prior]))).digest('hex')}`;
}
/** The signed blocks of a request, and whether each is still bound to what is before it. */
const bindings = (body: any): boolean[] => body.messages.flatMap((m: any, i: number) => blocksOf(m.content).flatMap((b, j, all) => (b.type === 'thinking'
  ? [b.signature === signature(body, [...body.messages.slice(0, i), { role: m.role, content: all.slice(0, j) }])] : [])));

before(async () => {
  binary = await pinnedBinary();
  sealNetwork();
  api = await startMockApi();
  api.reply = ({ body }) => {
    const bound = bindings(body);
    const unbound = bound.filter((ok) => !ok).length;
    seen.push({ signed: bound.length, unbound, status: unbound ? 400 : 200 });
    if (unbound) return { status: 400, error: { type: 'invalid_request_error', message: 'messages.1.content.0: `thinking` block is bound to a different conversation' } };
    const called = JSON.stringify(body.messages).includes('tool_result');
    return { blocks: [
      { type: 'thinking', thinking: summary, signature: signature(body, body.messages), late: true },
      called ? { type: 'text', text: 'An answer.' } : { type: 'tool_use', id: 'toolu_binding', name: 'mcp__pi__read_note', input: { name: 'fruit' } },
    ] };
  };
});
after(async () => {
  await Promise.all(services.map((s) => s.close()));
  await api?.close();
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const user = (text: string): Message => ({ role: 'user', content: text, timestamp: Date.now() });

/** A conversation on its own install, and a pi that can be started again with or without what the extension keeps. */
function conversation() {
  const made = fakeInstall(binary, api.url);
  roots.push(made.root);
  seen = [];
  const open = () => {
    const s = openClaudeService({ paths: made.paths, binary: async () => made.binary,
      settings: () => ({ claudeCodeContext: false, extraUsage: 'allow', webTools: true, contextWindow: '400k' }) });
    services.push(s);
    return s;
  };
  let service = open();
  const messages: Message[] = [];
  const turn = async (next: Message, system = SYSTEM): Promise<AssistantMessage> => {
    messages.push(next);
    const stream = service.streamSimple(MODEL, normalizeContext({ systemPrompt: system, messages, tools: [TOOL] as any }), { sessionId: 'binding', reasoning: 'high' });
    for await (const _ of stream) { /* drained */ }
    const message = await stream.result();
    messages.push(message);
    assert.notEqual(message.stopReason, 'error', message.errorMessage);
    return message;
  };
  const result: Message = { role: 'toolResult', toolCallId: 'toolu_binding', toolName: TOOL.name, content: [{ type: 'text', text: 'mango' }], isError: false, timestamp: Date.now() };
  /** pi started again; `forget` also loses the transcript and the notes, so the history is rebuilt from pi's messages. */
  const restart = async (forget: boolean) => {
    await service.close();
    if (forget) for (const dir of [made.paths.transcriptDir, made.paths.contextDir]) rmSync(dir, { recursive: true, force: true });
    service = open();
  };
  return { turn, restart, result };
}
const thinkingOf = (m: AssistantMessage) => m.content.flatMap((c) => (c.type === 'thinking' ? [c] : []));
const statuses = () => seen.map((r) => r.status);

for (const [name, text] of [['a summary that comes whole after the reasoning', 'A summary.'], ['a summary that never comes', '']] as const) {
  test(`${name}: pi keeps the block with its signature, and it goes back bound, warm and on a native resume`, async () => {
    summary = text;
    const c = conversation();
    const [block, ...more] = thinkingOf(await c.turn(user('Which fruit?')));
    assert.equal(more.length, 0);
    assert.equal(block?.thinking, text);
    assert.match(block?.thinkingSignature ?? '', /^SIG-/);
    await c.turn(c.result);
    await c.restart(false);
    await c.turn(user('Second'));
    assert.deepEqual(seen, [0, 1, 2].map((signed) => ({ signed, unbound: 0, status: 200 })));
  });
}

test('the system prompt changes in a conversation: Claude Code asks again without the thinking, and the next turn is not refused', async () => {
  summary = 'A summary.';
  const c = conversation();
  await c.turn(user('Which fruit?'));
  await c.turn(c.result);
  const changed = `${SYSTEM} Changed.`;
  await c.turn(user('Second'), changed);
  assert.deepEqual(statuses(), [200, 200, 400, 200]);
  assert.equal(seen.at(-1)!.signed, 0, 'the second try still had thinking');
  await c.turn(user('Third'), changed);
  assert.deepEqual(statuses(), [200, 200, 400, 200, 200]);
});

for (const pending of [false, true]) {
  test(`a rebuilt history without Claude Code's notes${pending ? ', with a tool call waiting' : ''}: the turn is answered on the second try, and the next one is not refused`, async () => {
    summary = 'A summary.';
    const c = conversation();
    await c.turn(user('Which fruit?'));
    if (!pending) await c.turn(c.result);
    const earlier = seen.length;
    await c.restart(true);
    await c.turn(pending ? c.result : user('Second'));
    await c.turn(user('Third'));
    assert.deepEqual(statuses().slice(earlier), [400, 200, 200]);
  });
}
