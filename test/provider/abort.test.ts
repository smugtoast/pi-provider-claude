// An abort that arrives while the provider holds the stream: after the whole answer was buffered, while events are queued, or
// while the ask dialog of the Extra Usage guard is open. The turn ends aborted, with one terminal event, and nothing follows it.
import assert from 'node:assert/strict';
import { scriptTest as nodeTest } from '../fixtures/platform.ts';
import { normalizeContext, type AssistantMessageEvent, type Message } from '@earendil-works/pi-ai';
import { claudeModel } from '../../src/models.ts';
import { isAlive } from '../../src/process-tree.ts';
import { until } from '../fixtures/until.ts';
import { answer, setup, tools, turn, user, type Env } from '../fixtures/fake-service.ts';

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { timeout: 15_000 }, fn);

test('an abort after the whole answer was buffered still ends aborted, with one terminal event', async () => {
  const env = setup([{ steps: [{ text: 'short answer' }] }], { mode: 'ask' });
  try {
    const c = new AbortController();
    const r = await turn(env, [user('Hi')], { signal: c.signal }, (e) => { if (e.type === 'text_delta') c.abort(); });
    assert.equal(r.terminals, 1);
    assert.equal(r.msg.stopReason, 'aborted', `got ${r.msg.stopReason}: ${r.events.map((e) => e.type).join(',')}`);
    assert.equal(r.msg.errorMessage, 'Request was aborted');
  } finally { await env.service.close(); }
});

test('an abort while the ask dialog is open ends aborted; a late yes emits nothing more', async () => {
  let answer!: (v: boolean) => void;
  const env = setup([{ steps: [{ overageInUse: true, text: 'billed' }] }], { mode: 'ask', extraUsage: { ask: () => new Promise((r) => { answer = r; }), warn: () => {}, allowed: new Set() } });
  try {
    const c = new AbortController();
    const stream = env.service.streamSimple(claudeModel('claude-haiku-5-5')!, normalizeContext({ systemPrompt: 'You are pi.', messages: [user('Hi')], tools }), { sessionId: 's1', signal: c.signal });
    const events: AssistantMessageEvent[] = [];
    const reading = (async () => { for await (const e of stream) events.push(e); })();
    await until(() => answer, 'the owner to be asked');
    c.abort();
    setTimeout(() => answer(true), 200);
    await reading;
    const msg = await stream.result();
    assert.equal(msg.stopReason, 'aborted');
    assert.equal(events.filter((e) => e.type === 'done' || e.type === 'error').length, 1);
  } finally { await env.service.close(); }
});

test('an abort while events are already queued ends aborted (abort raised from onProviderStreamEvent after a pause)', async () => {
  const env = setup([{ steps: [{ text: 'a fairly short answer' }] }], { mode: 'ask' });
  try {
    const c = new AbortController();
    let once = false;
    const r = await turn(env, [user('Hi')], {
      signal: c.signal,
      onProviderStreamEvent: async (e: any) => {
        if (!once && e.type === 'stream_event' && e.event?.type === 'message_start') { once = true; await new Promise((res) => setTimeout(res, 150)); c.abort(); }
      },
    });
    assert.equal(r.terminals, 1);
    assert.equal(r.msg.stopReason, 'aborted', `got ${r.msg.stopReason}: ${r.events.map((e) => e.type).join(',')}`);
  } finally { await env.service.close(); }
});

// pi stops a running tool by aborting the turn: it records the tool's result and an aborted answer, and makes no request. The
// process that waits for that tool can take nothing more, so it ends when the run does, not at the next prompt.
const call = { steps: [{ toolCalls: [{ name: 'read_note', args: { name: 'a' } }] }, { text: 'after the cancel' }] };
const stopped = (id: string): Message => ({ role: 'toolResult', toolCallId: id, toolName: 'read_note', content: [{ type: 'text', text: 'Operation aborted' }], isError: true, timestamp: Date.now() });
const pidOf = (env: Env) => env.log().find((l) => l.kind === 'spawn').pid as number;
const toolUse = async (env: Env) => {
  const asked = [user('Read it')];
  const first = await answer(env, asked);
  const id = first.msg.content.find((c) => c.type === 'toolCall')!.id;
  return [...asked, first.msg, stopped(id)];
};

test('a run cancelled while pi\'s tool runs ends the process that waits for it, and the next prompt resumes its transcript', async () => {
  const env = setup([call]);
  try {
    const history = await toolUse(env);
    const pid = pidOf(env);
    const aborted = { ...(history[1] as any), content: [], stopReason: 'aborted', timestamp: Date.now() } as Message;
    env.service.cancelled('s1', [...history, aborted]);
    await until(() => !isAlive(pid), 'the waiting process to end');
    assert.equal((await answer(env, [...history, aborted, user('Go on')])).msg.stopReason, 'stop');
    assert.equal(env.trace().filter((e) => e.event === 'decision' && e.decision === 'new-process').at(-1).resume, 'native');
  } finally { await env.service.close(); }
});

test('a cancelled run that failed, of which pi tells only the failure, ends the process too', async () => {
  const env = setup([call]);
  try {
    const history = await toolUse(env);
    const failure = { ...(history[1] as any), content: [], stopReason: 'aborted', timestamp: Date.now() } as Message;
    env.service.cancelled('s1', [failure]);
    await until(() => !isAlive(pidOf(env)), 'the waiting process to end');
  } finally { await env.service.close(); }
});

test('a cancel in another session, or of a run that awaits no tool, leaves the warm process', async () => {
  const env = setup([{ steps: [...call.steps, { text: 'still here' }] }]);
  try {
    const history = await toolUse(env);
    const pid = pidOf(env);
    env.service.cancelled('s2', history);
    const done = await answer(env, history);
    env.service.cancelled('s1', history);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(isAlive(pid), true);
    await answer(env, [...history, done.msg, user('More')]);
    assert.equal(env.log().filter((l) => l.kind === 'spawn').length, 1);
  } finally { await env.service.close(); }
});

// An extension's own agent can run under pi's session id. Its runs do not end pi's, and pi's cancel is not about its tool.
test('a cancel leaves the process of another conversation of the same session that waits for its own tool', async () => {
  // Two calls: the fake numbers each process's calls alike, where Claude's ids are never the same.
  const two = { steps: [{ toolCalls: [{ name: 'read_note', args: { name: 'a' } }, { name: 'read_note', args: { name: 'b' } }] }] };
  const env = setup([{ match: 'SYS-MAIN', ...call }, { match: 'SYS-OTHER', ...two }]);
  const ask = async (system: string) => {
    const messages = [user('Read it')];
    const stream = env.service.streamSimple(claudeModel('claude-haiku-5-5')!, normalizeContext({ systemPrompt: system, messages, tools }), { sessionId: 's1' });
    const first = await stream.result();
    const id = first.content.find((c) => c.type === 'toolCall')!.id;
    return [...messages, first as Message, stopped(id)];
  };
  try {
    const main = await ask('SYS-MAIN');
    await ask('SYS-OTHER');
    const [own, other] = env.log().filter((l) => l.kind === 'spawn').map((l) => l.pid as number);
    env.service.cancelled('s1', [user('Another prompt'), { ...(main[1] as any), content: [], stopReason: 'aborted' } as Message]); // cancelled before any tool
    env.service.cancelled('s1', main);
    await until(() => !isAlive(own!), 'the cancelled process to end');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(isAlive(other!), true);
  } finally { await env.service.close(); }
});
