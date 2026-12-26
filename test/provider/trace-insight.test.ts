// What the trace records for the `/claude-trace` insight lines (see test/trace-insight.test.ts for how they read it back): phase times of a
// turn, one-shot calls, a process end's calls, age and memory, and Extra Usage. Through the service against the fake `claude`;
// everything is read from the trace file, which holds metadata only.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { jsonLines } from '../fixtures/jsonl.ts';
import { scriptTest as nodeTest } from '../fixtures/platform.ts';
import { normalizeContext, type AssistantMessageEvent, type Message, type SimpleStreamOptions } from '@earendil-works/pi-ai';
import { dataPaths } from '../../src/env.ts';
import { claudeModel } from '../../src/models.ts';
import type { ClaudeSettings } from '../../src/settings.ts';
import { ContinuationError, openClaudeService, type ServiceOptions } from '../../src/provider/provider.ts';
import { BILLING_WAIT_MS, rssKb } from '../../src/provider/observe.ts';
import { until } from '../fixtures/until.ts';

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { timeout: 20_000 }, fn);
const FAKE = join(import.meta.dirname, '..', 'fixtures', 'fake-claude.mjs');
const MARKER = 'ZEBRA-MARKER-7731';
const roots: string[] = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

const settings = (change: Partial<ClaudeSettings> = {}): ClaudeSettings =>
  ({ claudeCodeContext: false, webTools: true, contextWindow: '400k', trace: true, ...change });

function setup(script: unknown[], options: Partial<ServiceOptions> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ppc-insight-'));
  roots.push(root);
  const paths = dataPaths(join(root, 'data'));
  mkdirSync(paths.configDir, { recursive: true });
  writeFileSync(join(paths.configDir, 'script.json'), JSON.stringify(script));
  const service = openClaudeService({ paths, binary: async () => FAKE, settings: () => settings(), ...options });
  const file = join(paths.data, 'trace', 's1.jsonl');
  const trace = (): any[] => jsonLines(file);
  const raw = () => existsSync(file) ? readFileSync(file, 'utf8') : '';
  return { root, paths, service, trace, raw };
}
type Env = ReturnType<typeof setup>;

const tools = [
  { name: 'read_note', description: 'Read a note.', parameters: { type: 'object', properties: { name: { type: 'string' } } } },
];
const user = (text: string): Message => ({ role: 'user', content: text, timestamp: Date.now() });
const result = (id: string, text: string): Message =>
  ({ role: 'toolResult', toolCallId: id, toolName: 'read_note', content: [{ type: 'text', text }], isError: false, timestamp: Date.now() });
const call = { name: 'read_note', args: { name: 'a' } };

async function step(env: Env, messages: Message[], extra: { tools?: typeof tools } & SimpleStreamOptions = {}) {
  const { tools: toolList = tools, ...options } = extra;
  const stream = env.service.streamSimple(claudeModel('claude-haiku-5-5')!, normalizeContext({ systemPrompt: 'You are pi.', messages, tools: toolList }), { sessionId: 's1', ...options });
  const events: AssistantMessageEvent[] = [];
  for await (const e of stream) events.push(e);
  return { msg: await stream.result(), events };
}
const named = (events: any[], event: string) => events.filter((e) => e.event === event);
const whole = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

// ---------------------------------------------------------------- phase times

test('a turn end records the phase times of the round: send, first text, billing wait and how it ended, and settle', async () => {
  const env = setup([{ steps: [{ toolCalls: [call] }, { text: `Done ${MARKER}.` }] }]);
  try {
    const first = await step(env, [user('Go')]);
    const second = await step(env, [user('Go'), first.msg, result('toolu_fake_1_0', 'eggs')]);
    assert.equal(second.msg.stopReason, 'stop');
    const [a, b] = named(env.trace(), 'turn-end');
    // A tool round: the billing wait ends at the control answer; no text was shown.
    assert.ok(whole(a.sendMs) && whole(a.billingMs) && whole(a.settleMs), JSON.stringify(a));
    assert.equal(a.billingEnd, 'answer');
    assert.equal(a.firstTextMs, undefined, 'a response with no text has no first text');
    assert.ok(a.settleMs >= a.billingMs, 'the settle holds the billing wait');
    assert.ok(a.ms >= a.sendMs + a.settleMs - 2, 'the phases are parts of the turn');
    // An answer: the turn's result ends the wait; the text came after the send.
    assert.ok(whole(b.sendMs) && whole(b.firstTextMs) && whole(b.billingMs) && whole(b.settleMs), JSON.stringify(b));
    assert.equal(b.billingEnd, 'result');
    assert.ok(b.firstTextMs >= b.sendMs);
    assert.ok(!env.raw().includes(MARKER));
  } finally { await env.service.close(); }
});

test('a billing wait that is never answered ends at the ceiling, and the turn end says so', async () => {
  const env = setup([{ statusReply: 'none', steps: [{ toolCalls: [call] }] }]);
  try {
    assert.equal((await step(env, [user('Go')])).msg.stopReason, 'toolUse');
    const [a] = named(env.trace(), 'turn-end');
    assert.equal(a.billingEnd, 'timeout');
    assert.ok(a.billingMs >= 90 && a.billingMs < 1000, String(a.billingMs));
  } finally { await env.service.close(); }
});

test('a failed turn records only the phases it reached', async () => {
  const env = setup([{ steps: [{ error: 'boom' }] }]);
  try {
    assert.equal((await step(env, [user('Go')])).msg.stopReason, 'error');
    const [a] = named(env.trace(), 'turn-end');
    assert.equal(a.firstTextMs, undefined);
    assert.equal(a.billingMs, undefined);
    assert.equal(a.billingEnd, undefined);
  } finally { await env.service.close(); }
});

// ---------------------------------------------------------------- one-shot calls

test('a call with no tools is marked one-shot on its turn, its turn end and its process end; a call with tools is not', async () => {
  const env = setup([{ steps: [{ text: 'one' }, { text: 'two' }] }], { idleMs: 100, oneShotIdleMs: 100 });
  try {
    await step(env, [user('review this')], { tools: [] });
    await step(env, [user('chat')], { sessionId: 's1' });
    const events = env.trace();
    const [shot, chat] = named(events, 'turn');
    assert.equal(shot.oneShot, true);
    assert.equal(shot.tools, 0);
    assert.equal(chat.oneShot, undefined);
    const [shotEnd, chatEnd] = named(events, 'turn-end');
    assert.equal(shotEnd.oneShot, true);
    assert.equal(chatEnd.oneShot, undefined);
    await until(() => named(env.trace(), 'process-end').length === 2, 'both processes ended');
    const ends = named(env.trace(), 'process-end');
    assert.deepEqual(ends.map((e) => e.oneShot).sort(), [true, undefined]);
  } finally { await env.service.close(); }
});

// ---------------------------------------------------------------- process end: calls, age, memory

test('a process end records the calls the process served, its age and, on Linux, its memory when the extension stopped it', async () => {
  const env = setup([{ steps: [{ toolCalls: [call] }, { text: 'Done.' }] }], { idleMs: 300 });
  try {
    const first = await step(env, [user('Go')]);
    await step(env, [user('Go'), first.msg, result('toolu_fake_1_0', 'eggs')]);
    await until(() => named(env.trace(), 'process-end').length === 1, 'the process end in the trace');
    const [end] = named(env.trace(), 'process-end');
    assert.equal(end.cause, 'idle-timeout');
    assert.equal(end.calls, 2);
    assert.ok(whole(end.ageMs) && end.ageMs >= 300, String(end.ageMs));
    if (process.platform === 'linux') assert.ok(whole(end.rssKb) && end.rssKb > 0, `rssKb ${end.rssKb}`);
    else assert.equal(end.rssKb, undefined, 'memory is read from /proc, which only Linux has');
    assert.equal(end.oneShot, undefined);
  } finally { await env.service.close(); }
});

test('a process that left by itself has no memory figure: it was gone before anyone could read it', async () => {
  const env = setup([{ steps: [{ crash: 'bye\n' }] }]);
  try {
    assert.equal((await step(env, [user('hi')])).msg.stopReason, 'error');
    await until(() => named(env.trace(), 'process-end').length === 1, 'the process end in the trace');
    const [end] = named(env.trace(), 'process-end');
    assert.equal(end.calls, 1);
    assert.ok(whole(end.ageMs));
    assert.equal(end.rssKb, undefined);
  } finally { await env.service.close(); }
});

// ---------------------------------------------------------------- the rest of the outcomes the trace records


const ASK_SUMMARY = 'SUMMARIZE-NOW';
async function conversation(env: Env): Promise<void> {
  const messages: Message[] = [user('hello')];
  messages.push((await step(env, messages)).msg, user('more'));
  await step(env, messages);
}

test('a billing wait that Claude Code\'s next response cut short ends with next, and the process leaving ends it with exit', async () => {
  // An empty response: Claude Code asks again by itself, so the wait of the first response ends at the next one. The second fails the turn,
  // which keeps the phases it had reached.
  const next = setup([{ steps: [{ empty: true }, { error: 'boom' }] }]);
  try {
    assert.equal((await step(next, [user('Go')])).msg.stopReason, 'error');
    const [end] = named(next.trace(), 'turn-end');
    assert.equal(end.reason, 'api-error');
    assert.equal(end.billingEnd, 'next');
    assert.ok(whole(end.billingMs) && whole(end.sendMs), JSON.stringify(end));
  } finally { await next.service.close(); }

  const exit = setup([{ steps: [{ toolCalls: [call], exitAfterMessage: true }] }]);
  try {
    await step(exit, [user('Go')]);
    const [end] = named(exit.trace(), 'turn-end');
    // The wait ends at the exit or at the ceiling, whichever comes first. Linux sees the exit well within it, so the exit is what it
    // must record there; a slower runner (macOS in CI) can see the exit later, and then only a ceiling that really ran out may end it.
    if (process.platform === 'linux' || end.billingEnd !== 'timeout') assert.equal(end.billingEnd, 'exit', JSON.stringify(end));
    else assert.ok(end.billingMs >= BILLING_WAIT_MS - 1, JSON.stringify(end));
    assert.ok(whole(end.billingMs) && end.billingMs < 1000, JSON.stringify(end));
  } finally { await exit.service.close(); }
});

test('memory is read from /proc on Linux only: a positive whole number of kilobytes there, nothing anywhere else or for a process that is gone', () => {
  for (const platform of ['darwin', 'win32', 'freebsd']) assert.equal(rssKb(process.pid, platform), undefined, platform);
  assert.equal(rssKb(undefined, 'linux'), undefined);
  assert.equal(rssKb(2 ** 22 + 1, 'linux'), undefined, 'a pid that is not running');
  const own = rssKb(process.pid);
  if (process.platform === 'linux') assert.ok(Number.isInteger(own) && own! > 0, String(own));
  else assert.equal(own, undefined);
});
