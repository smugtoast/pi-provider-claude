// The extension's own price table (src/prices.ts) and how a model is looked up in it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { apiListRates, ratesReader, type Rates } from '../src/cost.ts';

const RATES: Rates = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

// US dollars per million tokens: input, output, cache read, 5-minute cache write.
const LISTED: Record<string, [number, number, number, number]> = {
  'claude-opus-5-6': [4, 20, 0.2, 5],
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-fable-5-2': [8, 40, 0.2, 10],
  'claude-fable-5-1': [10, 50, 0.25, 12.5],
  'claude-sonnet-5-6': [2, 10, 0.1, 2.5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-fable-5': [10, 50, 1, 12.5],
  'claude-opus-5': [5, 25, 0.5, 6.25],
  'claude-sonnet-5': [2, 10, 0.2, 2.5],
};

test('each model has its list price; only Haiku 5.5 has a long-context tier', () => {
  for (const [id, [input, output, cacheRead, cacheWrite]] of Object.entries(LISTED)) {
    const tiers = id === 'claude-haiku-5-5' ? { tiers: [{ inputTokensAbove: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }] } : {};
    assert.deepEqual(apiListRates(id), { input, output, cacheRead, cacheWrite, ...tiers }, id);
  }
});

const OPUS_55: Rates = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
const OPUS_5: Rates = { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 };
const SONNET_55: Rates = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

const familyTable = () => ratesReader(new Map<string, Rates>([
  ['claude-opus-5', OPUS_5],
  ['claude-opus-5-5', OPUS_55],
  ['claude-sonnet-5-5', SONNET_55],
  ['claude-3-5-sonnet-20241022', RATES],
  ['claude-opus-4-20250514', RATES],
]));

test('a model the table lacks is priced at the newest model of its family that is not newer than it', () => {
  const rates = familyTable();
  assert.deepEqual(rates('claude-opus-5-6'), OPUS_55);
  assert.deepEqual(rates('claude-sonnet-5-6'), SONNET_55);
  assert.deepEqual(rates('claude-opus-5-7'), OPUS_55, 'a later minor still falls to the newest older one');
  assert.deepEqual(rates('claude-opus-6'), OPUS_55, 'a new major falls to the newest model of the family');
});

test('a model of the table keeps its own price, and a family model is never priced at a newer one', () => {
  const rates = familyTable();
  assert.deepEqual(rates('claude-opus-5-5'), OPUS_55);
  assert.deepEqual(rates('claude-opus-5'), OPUS_5, 'the id without a minor is version 5.0, below 5.5');
  assert.equal(rates('claude-sonnet-5'), undefined, 'the only Sonnet in the table is newer than 5.0');
  assert.equal(rates('claude-opus-4-9'), undefined, 'the table has no Opus 4.9 or older that follows the id pattern');
});

test('no model in the family, or an id that is not a family id, is no price', () => {
  const rates = familyTable();
  for (const id of ['claude-haiku-5-6', 'claude-unknown', 'gpt-5', 'claude-opus-5-6-extra', 'toString']) assert.equal(rates(id), undefined, id);
});

const R = (n: number): Rates => ({ input: n, output: n, cacheRead: n, cacheWrite: n });

test('the family fallback orders two-digit minors and keeps dated ids apart', () => {
  const rates = ratesReader(new Map([['claude-opus-5-5', R(5)], ['claude-opus-5-6-20261201', R(9)], ['claude-opus-4-1', R(4)], ['claude-opus-5-10', R(10)], ['claude-sonnet-4-5-20250929', R(7)]]));
  assert.deepEqual(rates('claude-opus-5-6'), R(5));
  assert.deepEqual(rates('claude-opus-5-6-20261201'), R(9), 'an exact dated id wins');
  assert.equal(rates('claude-opus-5-7-20270101'), undefined, 'a dated id the table lacks is not priced');
  assert.deepEqual(rates('claude-opus-5-9'), R(5), '5-10 is newer than 5-9');
  assert.deepEqual(rates('claude-opus-5-11'), R(10));
  assert.deepEqual(rates('claude-opus-5-0'), R(4));
  assert.equal(rates('claude-sonnet-4-6'), undefined, 'dated entries are not family models');
  assert.equal(rates(''), undefined);
});

// S1: the price of a turn never comes from pi-ai's catalog. A child process in which that module cannot be imported at all
// still prices a call. Bun has no `module.registerHooks`.
test('a price does not need pi-ai\'s catalog: with that module failing to import, a call is still priced', { skip: process.versions.bun ? 'needs module.registerHooks' : false }, () => {
  const hook = 'import { registerHooks } from "node:module"; registerHooks({ resolve(s, c, next) { if (s === "@earendil-works/pi-ai/providers/all") throw new Error("the catalog was imported"); return next(s, c); } });';
  const script = `
    const { priceAtListRates } = await import(${JSON.stringify(new URL('../src/cost.ts', import.meta.url).href)});
    const usage = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, totalTokens: 4e6, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    await priceAtListRates(usage, 'claude-opus-5-5');
    console.log(JSON.stringify([usage.cost.input, usage.cost.output, usage.cost.cacheRead, usage.cost.cacheWrite]));
  `;
  const child = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(hook)}`, '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), [4, 20, 0.2, 5]);
});
