// The extension's own price table (src/prices.ts) against what the pinned Claude Code computes for the same tokens. The
// API-equivalent cost is that table's alone, so a new pin that brings a model, or prices one differently, has to fail here
// (on the update pull request) rather than show the owner a wrong amount. What to do then: docs/maintaining.md.
// Checked for every model the extension declares and every one Claude Code reports in `initialize`: the scripted API
// answers one request with known token counts, and Claude Code's `total_cost_usd` for it is compared with our price.
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { after, before, test } from 'node:test';
import type { Usage } from '@earendil-works/pi-ai';
import { apiListRates, priceAtListRates } from '../../src/cost.ts';
import { claudeEnv, CLAUDE_CODE_VERSION } from '../../src/env.ts';
import { claudeModels, type ReportedModel } from '../../src/models.ts';
import { ClaudeProcess } from '../../src/provider/claude-process.ts';
import { fakeInstall, pinnedBinary, sealNetwork } from './claude.ts';
import { startMockApi, type MockApi, type Usage as ApiUsage } from './mock-api.ts';

/** The tokens of one request: `write5m` and `write1h` are the two lifetimes of a cache write. */
interface Tokens { input: number; output: number; cacheRead: number; write5m: number; write1h: number }

const NONE: Tokens = { input: 0, output: 0, cacheRead: 0, write5m: 0, write1h: 0 };
const COLUMNS: [keyof Tokens, string][] = [['input', 'input'], ['output', 'output'], ['cacheRead', 'cache read'], ['write5m', '5-minute cache write'], ['write1h', '1-hour cache write']];
/** A request under every tier, and one over any tier we or Claude Code might have. */
const SMALL = 10_000;
const LONG = 900_000;

/** Every column at once, its input side (input, cache read and cache write) adding up to `prompt`: what a tier looks at. */
const mixed = (prompt: number): Tokens => {
  const cacheRead = Math.floor(prompt * 0.3), write5m = Math.floor(prompt * 0.2), write1h = Math.floor(prompt * 0.1);
  return { input: prompt - cacheRead - write5m - write1h, output: 7_000, cacheRead, write5m, write1h };
};

/** One column alone: `prompt` tokens of it, or for output, `SMALL` of it after a request of `prompt` input tokens. */
const alone = (column: keyof Tokens, prompt: number): Tokens =>
  column === 'output' ? { ...NONE, input: prompt === SMALL ? 0 : prompt, output: SMALL } : { ...NONE, [column]: prompt };

/** The cases of a model: each column under and over each tier of its price, and both sides of each tier's threshold. */
function casesOf(id: string): { name: string; tokens: Tokens }[] {
  const thresholds = (apiListRates(id)?.tiers ?? []).map((t) => t.inputTokensAbove);
  return [
    ...[SMALL, ...thresholds.map((t) => t + 1)].flatMap((prompt) => COLUMNS.map(([column, label]) => ({ name: `${label}, ${prompt === SMALL ? 'short' : `over ${prompt - 1}`}`, tokens: alone(column, prompt) }))),
    ...thresholds.flatMap((t) => [t, t + 1]).map((prompt) => ({ name: `every column, ${prompt} input-side tokens`, tokens: mixed(prompt) })),
    { name: `every column, ${LONG} input-side tokens`, tokens: mixed(LONG) },
  ];
}

const apiUsage = (t: Tokens): ApiUsage => ({
  input_tokens: t.input, output_tokens: t.output, cache_read_input_tokens: t.cacheRead, cache_creation_input_tokens: t.write5m + t.write1h,
  cache_creation: { ephemeral_5m_input_tokens: t.write5m, ephemeral_1h_input_tokens: t.write1h },
});

/** What the extension says the request costs, the way it prices a turn's usage; 0 when it has no price for the model. */
function ourCost(id: string, t: Tokens): number {
  const usage: Usage = {
    input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.write5m + t.write1h, cacheWrite1h: t.write1h,
    totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  return priceAtListRates(usage, id).cost.total;
}

let api: MockApi;
let binary: string;
const roots: string[] = [];
const processes: ClaudeProcess[] = [];
/** The token counts the mock answers with, by the marker in the request's message. */
const answers = new Map<string, ApiUsage>();
const asked = new Map<string, string[]>();

before(async () => {
  binary = await pinnedBinary();
  sealNetwork();
  api = await startMockApi();
  api.reply = (req) => {
    const marker = /price-case-\d+\./.exec(JSON.stringify(req.body.messages))?.[0];
    const usage = marker && answers.get(marker);
    if (!usage) throw new Error('a request that no case sent');
    asked.set(marker, [...(asked.get(marker) ?? []), req.body.model]);
    return { blocks: [{ type: 'text', text: 'OK' }], usage };
  };
});
after(async () => {
  await Promise.all(processes.map((p) => p.stop()));
  await api?.close();
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** A Claude Code process of its own, started as the extension starts one. */
function start(model: string, onModels?: (models: ReportedModel[]) => void): ClaudeProcess {
  const made = fakeInstall(binary, api.url);
  roots.push(made.root);
  const proc = new ClaudeProcess({
    claudePath: made.binary, env: claudeEnv(made.paths), model, systemPrompt: 'You are pi.', tools: [], cwd: made.root, runDir: made.paths.runDir,
    ...(onModels ? { onModels } : {}),
  });
  processes.push(proc);
  return proc;
}

/** What Claude Code says one request to `model` with these tokens cost, in US dollars. */
async function claudeCost(model: string, marker: string, tokens: Tokens): Promise<number> {
  answers.set(marker, apiUsage(tokens));
  const proc = start(model);
  try {
    await proc.ready;
    proc.send([{ type: 'text', text: marker }]);
    const deadline = AbortSignal.timeout(60_000);
    for (;;) {
      const e = await proc.next(deadline);
      assert.ok(e && e.type !== 'exit', `${model}: Claude Code ended before its result`);
      if (e.type !== 'result') continue;
      assert.equal(e.is_error, false, `${model}: ${String(e.result)}`);
      // One request, for this model, counted as it was answered: else the amount is not the one to compare.
      assert.deepEqual(asked.get(marker), [model], `${model}: Claude Code did not send one request for it`);
      const used = Object.values(e.modelUsage as Record<string, any>);
      assert.deepEqual(
        used.map((u) => [u.inputTokens, u.outputTokens, u.cacheReadInputTokens, u.cacheCreationInputTokens]),
        [[tokens.input, tokens.output, tokens.cacheRead, tokens.write5m + tokens.write1h]], `${model}: Claude Code counted other tokens`);
      assert.equal(typeof e.total_cost_usd, 'number', `${model}: no total_cost_usd in the result`);
      return e.total_cost_usd;
    }
  } finally {
    await proc.stop();
  }
}

/** The models the extension declares, and those the pinned Claude Code reports. */
async function modelsToPrice(): Promise<string[]> {
  const reported: ReportedModel[] = [];
  const proc = start('claude-sonnet-5-5', (models) => reported.push(...models));
  try { await proc.ready; } finally { await proc.stop(); }
  assert.ok(reported.length > 0, 'initialize reported no models');
  return [...new Set([...claudeModels(1_000_000).map((m) => m.id), ...reported.map((r) => r.resolvedModel)])];
}

test('every model\'s price is the one Claude Code computes: input, output, cache read, 5-minute and 1-hour cache writes, and both sides of each tier', async (t) => {
  const models = await modelsToPrice();
  t.diagnostic(`priced: ${models.join(', ')}`);
  const cases = models.flatMap((id) => casesOf(id).map((c) => ({ id, ...c }))).map((c, i) => ({ ...c, marker: `price-case-${i}.` }));
  const wrong: string[] = [];
  let next = 0;
  // A few at a time: each case is a process of its own, so that its total is that of one request.
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < cases.length) {
      const { id, name, tokens, marker } = cases[next++]!;
      const theirs = await claudeCost(id, marker, tokens);
      const ours = ourCost(id, tokens);
      if (Math.abs(ours - theirs) <= 1e-9) continue;
      const price = apiListRates(id) ? `the extension prices it at $${ours}` : `the extension has no price for it ($${ours})`;
      wrong.push(`${id} (${name}; ${JSON.stringify(tokens)}): ${price}, Claude Code ${CLAUDE_CODE_VERSION} at $${theirs}`);
    }
  }));
  assert.ok(wrong.length === 0, `${wrong.length} of ${cases.length} prices differ; see "When the price check fails" in docs/maintaining.md.\n${wrong.sort().join('\n')}`);
});
