// Extra Usage through the service: the report of every answer reaches the listener, which tells of it, and nothing is stopped.
import assert from 'node:assert/strict';
import { scriptTest as nodeTest } from '../fixtures/platform.ts';
import type { Message } from '@earendil-works/pi-ai';
import { billedToExtraUsage, type RateLimitInfo } from '../../src/billing.ts';
import { setup, turn, user } from '../fixtures/fake-service.ts';
import { until } from '../fixtures/until.ts';

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { timeout: 15_000 }, fn);

function open(steps: unknown[]) {
  const billed: RateLimitInfo[] = [];
  const env = setup([{ steps }], { onRateLimit: (info) => { if (info.overageInUse) billed.push(info); } });
  return { env, billed };
}

test('each signal alone counts as billed to Extra Usage; a refused overage does not', () => {
  for (const info of [{ overageInUse: true }, { isUsingOverage: true }, { rateLimitType: 'overage', status: 'allowed' }]) assert.equal(billedToExtraUsage(info), true, JSON.stringify(info));
  for (const info of [{}, { status: 'allowed', isUsingOverage: false }, { rateLimitType: 'overage', status: 'rejected' }]) assert.equal(billedToExtraUsage(info), false, JSON.stringify(info));
});

test('a billed answer and a billed continuation after tool results go on, each response counted in the trace', async () => {
  const { env, billed } = open([{ toolCalls: [{ name: 'read_note', args: {} }], overageInUse: true }, { text: 'billed', overageInUse: true }]);
  try {
    const messages: Message[] = [user('Hi')];
    const first = await turn(env, messages);
    assert.equal(first.msg.stopReason, 'toolUse');
    messages.push(first.msg, { role: 'toolResult', toolCallId: 'toolu_fake_1_0', toolName: 'read_note', content: [{ type: 'text', text: 'x' }], isError: false, timestamp: Date.now() });
    assert.equal((await turn(env, messages)).msg.stopReason, 'stop');
    assert.equal(billed.length, 1, 'Claude Code reports the state only when it changes');
    assert.equal(env.trace().filter((e) => e.event === 'extra-usage').length, 2);
  } finally { await env.service.close(); }
});

for (const stop of ['refusal', 'sensitive', 'weird']) {
  test(`the report of a billed answer that ends with "${stop}" reaches the listener before the turn ends`, async () => {
    const { env, billed } = open([{ text: 'no', stop, overageInUse: true, reportAfterMs: 200 }]);
    try {
      assert.equal((await turn(env, [user('Hi')])).msg.stopReason, 'error');
      assert.equal(billed.length, 1);
    } finally { await env.service.close(); }
  });
}

test('the report of a billed answer that is cancelled reaches the listener', async () => {
  const { env, billed } = open([{ text: 'half', hold: true, overageInUse: true }]);
  try {
    const stop = new AbortController();
    const r = await turn(env, [user('Hi')], { signal: stop.signal }, (e) => { if (e.type === 'text_delta') stop.abort(); });
    assert.equal(r.msg.stopReason, 'aborted');
    await until(() => billed.length === 1, 'the report');
  } finally { await env.service.close(); }
});

test('a report that comes after the answer went to pi reaches the listener with no further turn', async () => {
  const { env, billed } = open([{ text: 'ok', overageInUse: true, billingDelayMs: 1_500 }]);
  try {
    assert.equal((await turn(env, [user('Hi')])).msg.stopReason, 'stop');
    await until(() => billed.length === 1, 'the late report');
  } finally { await env.service.close(); }
});

test('a throwing listener does not fail the turn', async () => {
  const env = setup([{ steps: [{ text: 'ok', overageInUse: true }] }], { onRateLimit: () => { throw new Error('listener'); } });
  try {
    assert.equal((await turn(env, [user('Hi')])).msg.stopReason, 'stop');
  } finally { await env.service.close(); }
});
