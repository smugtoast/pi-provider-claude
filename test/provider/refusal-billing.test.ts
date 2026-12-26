// An answer that breaks off has no report of what it cost: the owner is told it is not known.
import assert from 'node:assert/strict';
import { scriptTest as nodeTest } from '../fixtures/platform.ts';
import { isRetryableAssistantError } from '@earendil-works/pi-ai';
import { COST_UNKNOWN } from '../../src/provider/provider.ts';
import { setup, turn, user, type Env } from '../fixtures/fake-service.ts';

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { timeout: 15_000 }, fn);

function open(steps: unknown[]) {
  const warned: string[] = [];
  return { env: setup([{ steps }], { warn: (m) => { warned.push(m); } }), warned };
}
const requests = (env: Env) => env.log().filter((e) => e.kind === 'request').length;
const say = async (env: Env) => (await turn(env, [user('Hi')])).msg;

test('the sentence ends with the advice', () => {
  assert.equal(COST_UNKNOWN, 'Claude Code billing: the cost of the answer that broke off is not known. To be sure you are never billed, turn Extra Usage off at claude.ai/settings/usage.');
});

test('an answer that breaks off is told once that its cost is not known, and the next one goes on', async () => {
  const { env, warned } = open([{ text: 'half', broken: true }, { text: 'ok' }]);
  try {
    const msg = await say(env);
    assert.equal(msg.errorMessage, 'The answer broke off before it ended.');
    assert.equal(isRetryableAssistantError(msg), false, 'pi does not send it again, as before');
    assert.deepEqual(warned, [COST_UNKNOWN]);
    assert.equal((await say(env)).stopReason, 'stop');
    assert.deepEqual([warned.length, requests(env)], [1, 2]);
  } finally { await env.service.close(); }
});

test('an answer cut off by an error of Claude Code is told as not known', async () => {
  const { env, warned } = open([{ text: 'half', cut: 'API Error: 529 overloaded' }]);
  try {
    assert.match((await say(env)).errorMessage!, /529/);
    assert.deepEqual(warned, [COST_UNKNOWN]);
  } finally { await env.service.close(); }
});

test('an answer that broke off and that Claude Code asked again by itself is told, though the turn ends well', async () => {
  const { env, warned } = open([{ text: 'half', restart: true }, { text: 'whole' }]);
  try {
    assert.equal((await say(env)).stopReason, 'stop');
    assert.deepEqual(warned, [COST_UNKNOWN]);
  } finally { await env.service.close(); }
});

test('nothing is said of the cost of a whole, refused or cancelled answer, or of a request the API refused', async () => {
  const { env, warned } = open([{ text: 'ok' }, { text: 'no', stop: 'refusal' }, { text: 'half', hold: true }, { error: 'API Error: 400 bad' }]);
  try {
    await say(env);
    assert.equal((await say(env)).errorMessage, 'The model refused to complete the request');
    const stop = new AbortController();
    assert.equal((await turn(env, [user('Hi')], { signal: stop.signal }, (e) => { if (e.type === 'text_delta') stop.abort(); })).msg.stopReason, 'aborted');
    await say(env);
    assert.deepEqual(warned, []);
  } finally { await env.service.close(); }
});
