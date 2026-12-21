// The models Claude Code reports in its `initialize` response, through the service on the scripted fake `claude`
// (test/fixtures/fake-claude.mjs, whose script entry may list `models`): handed to the host once per process, and a turn on a model
// learned that way runs Claude Code on its real id.
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { scriptTest as nodeTest } from '../fixtures/platform.ts';
import { normalizeContext, type Message } from '@earendil-works/pi-ai';
import { claudeModel, parseReportedModels, type ReportedModel } from '../../src/models.ts';
import { setup, tools, user, type Env } from '../fixtures/fake-service.ts';

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { timeout: 20_000 }, fn);
const envs: Env[] = [];
after(async () => { await Promise.all(envs.map((e) => e.service.close())); });

const REPORT = [
  { value: 'default', resolvedModel: 'claude-opus-5-7', displayName: 'Default (recommended)', description: 'Opus 5.7 · For complex work', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], supportsThinkingOff: false },
  { value: 'opus', resolvedModel: 'claude-opus-5-7', displayName: 'Opus', description: 'Opus 5.7 · For complex work', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], supportsThinkingOff: false },
];

function service(script: unknown[]) {
  const reports: ReportedModel[][] = [];
  const env = setup(script, { onModels: (models) => reports.push(models) });
  envs.push(env);
  return { env, reports };
}

async function run(env: Env, modelId: string, reported: ReportedModel[] = [], messages: Message[] = [user('Hi')]) {
  const model = claudeModel(modelId, 400_000, reported)!;
  const stream = env.service.streamSimple(model, normalizeContext({ systemPrompt: 'You are pi.', messages, tools }), { sessionId: 's1', signal: AbortSignal.timeout(10_000) });
  for await (const _ of stream) { /* drained */ }
  return stream.result();
}
const spawns = (env: Env) => env.log().filter((l) => l.kind === 'spawn');
const modelFlag = (spawn: { args: string[] }) => spawn.args[spawn.args.indexOf('--model') + 1];

test('S2, D1: the models a new Claude Code process reports reach the host once for that process, with no account data', async () => {
  const { env, reports } = service([{ models: REPORT, steps: [{ text: 'One.' }, { text: 'Two.' }] }]);
  const first = await run(env, 'claude-haiku-5-5');
  await run(env, 'claude-haiku-5-5', [], [user('Hi'), first, user('Again')]);
  assert.equal(spawns(env).length, 1, 'the second turn used the warm process');
  assert.equal(reports.length, 1, 'once per process, not per turn');
  assert.deepEqual(reports[0]!.map((m) => [m.value, m.resolvedModel, m.supportedEffortLevels, m.supportsThinkingOff]), REPORT.map((m) => [m.value, m.resolvedModel, m.supportedEffortLevels, m.supportsThinkingOff]));
  assert.ok(!JSON.stringify(reports).includes('fake-account@example.invalid') && !JSON.stringify(reports).includes('0000000000aa'), 'the account of the response is not handed on');
});

test('S4: a turn on a model learned from Claude Code runs it on its real id, never an alias', async () => {
  const { env, reports } = service([{ models: REPORT, steps: [{ text: 'Hi.' }] }]);
  await run(env, 'claude-opus-5-7', parseReportedModels(REPORT));
  assert.deepEqual(spawns(env).map(modelFlag), ['claude-opus-5-7']);
  assert.equal(reports.length, 1);
});

test('S6: a Claude Code that reports no models (or an empty list) hands the host nothing, and the turn runs as before', async () => {
  const { env, reports } = service([{ steps: [{ text: 'Hi.' }] }]);
  const answer = await run(env, 'claude-haiku-5-5');
  assert.deepEqual(answer.content, [{ type: 'text', text: 'Hi.' }]);
  assert.deepEqual(spawns(env).map(modelFlag), ['claude-haiku-5-5']);
  assert.deepEqual(reports, []);
});

test('a host listener that throws does not fail the turn', async () => {
  const env = setup([{ models: REPORT, steps: [{ text: 'Hi.' }] }], { onModels: () => { throw new Error('listener'); } });
  envs.push(env);
  assert.deepEqual((await run(env, 'claude-haiku-5-5')).content, [{ type: 'text', text: 'Hi.' }]);
});
