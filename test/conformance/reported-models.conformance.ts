// The models the extension learns from Claude Code (src/models.ts), checked on the real pinned binary: its `initialize` response
// still carries `models`, each with the fields the extension reads, and the extension's own process reports them. A Claude
// Code release that renames or drops them would silently leave the static list as the only one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { claudeEnv } from '../../src/env.ts';
import { claudeModels, parseReportedModels, type ReportedModel } from '../../src/models.ts';
import { ClaudeProcess } from '../../src/provider/claude-process.ts';
import { fakeInstall, pinnedBinary, sealNetwork } from './claude.ts';
import { startMockApi, type MockApi } from './mock-api.ts';

let api: MockApi;
let binary: string;
const roots: string[] = [];
const processes: ClaudeProcess[] = [];

before(async () => {
  binary = await pinnedBinary();
  sealNetwork();
  api = await startMockApi();
});
after(async () => {
  await Promise.all(processes.map((p) => p.stop()));
  await api?.close();
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function install() {
  const made = fakeInstall(binary, api.url);
  roots.push(made.root);
  return made;
}

/** The response of the pinned binary to the `initialize` request the extension sends, as it comes, before the extension reads it. */
async function rawInitialize(): Promise<any> {
  const made = install();
  const child = spawn(made.binary, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--setting-sources', ''], { cwd: made.root, env: claudeEnv(made.paths), stdio: ['pipe', 'pipe', 'ignore'] });
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer = new Promise<any>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('initialize timed out')), 60_000);
      createInterface({ input: child.stdout }).on('line', (line) => {
        try {
          const e = JSON.parse(line);
          if (e.type === 'control_response' && e.response?.request_id === 'raw-1') resolve(e.response);
        } catch { /* another event */ }
      });
      child.on('exit', () => reject(new Error('claude exited before it answered initialize')));
    });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'raw-1', request: { subtype: 'initialize', systemPrompt: ['You are pi.'] } }) + '\n');
    return await answer;
  } finally {
    clearTimeout(timer);
    child.kill();
  }
}

test('initialize still answers with the models Claude Code offers, each with a real id, an alias, its effort levels and whether thinking can be turned off', async () => {
  const response = await rawInitialize();
  assert.equal(response.subtype, 'success', JSON.stringify(response.error));
  const models: any[] = response.response?.models;
  assert.ok(Array.isArray(models) && models.length > 0, 'initialize carries no models');
  for (const m of models) {
    assert.equal(typeof m.value, 'string');
    assert.match(m.resolvedModel, /^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/, `${m.value}: not a real model id`);
    assert.ok(Array.isArray(m.supportedEffortLevels) && m.supportedEffortLevels.every((l: unknown) => ['low', 'medium', 'high', 'xhigh', 'max'].includes(l as string)), `${m.value}: effort levels ${JSON.stringify(m.supportedEffortLevels)}`);
    assert.equal(typeof m.supportsThinkingOff, 'boolean', `${m.value}: supportsThinkingOff`);
    assert.match(m.description, /^[A-Za-z]+ \d+(?:\.\d+)* ·/, `${m.value}: the description no longer starts with the model's name`);
  }
  assert.ok(models.some((m) => m.value === 'default'), 'no `default` alias');
  assert.equal(parseReportedModels(models).length, models.length, 'the extension reads every model');
  // Every real id is offered by pi, with the levels Claude Code lists for it where the static list does not know the model.
  const offered = new Map(claudeModels(1_000_000, parseReportedModels(models)).map((m) => [m.id, m]));
  for (const m of models) assert.ok(offered.has(m.resolvedModel), `${m.resolvedModel} is not offered`);
  const first = [...offered.values()][0]!;
  assert.equal(first.id, models.find((m) => m.value === 'default').resolvedModel, 'the default alias\'s model comes first');
  assert.ok(getSupportedThinkingLevels(first).length > 0);
});

test('the extension\'s own process reports the models once its start succeeds, and nothing of the account', async () => {
  const made = install();
  const reports: ReportedModel[][] = [];
  const proc = new ClaudeProcess({
    claudePath: made.binary, env: claudeEnv(made.paths), model: 'claude-sonnet-5-5', systemPrompt: 'You are pi.', tools: [], cwd: made.root, runDir: made.paths.runDir,
    onModels: (models) => reports.push(models),
  });
  processes.push(proc);
  await proc.ready;
  assert.equal(reports.length, 1);
  assert.ok(reports[0]!.length > 0);
  assert.ok(!JSON.stringify(reports).includes('conformance@example.invalid'), 'the account email is not in what is reported');
});
