// Reading pi-ai's price catalog. A catalog that cannot be read is not remembered as missing: the next ask tries again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiListRates, catalogReader, type Rates } from '../src/cost.ts';

const RATES: Rates = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

test('a catalog that failed to load is asked again by the next call, and each failure says why', async () => {
  let loads = 0;
  let failing = true;
  const rates = catalogReader(async () => {
    loads++;
    if (failing) throw new Error('boom');
    return new Map([['claude-x', RATES]]);
  });
  const why: string[] = [];
  assert.equal(await rates('claude-x', (reason) => why.push(reason)), undefined);
  assert.equal(await rates('claude-x', (reason) => why.push(reason)), undefined);
  assert.deepEqual(why, ['boom', 'boom']);
  assert.equal(loads, 2, 'a failure is not cached');
  failing = false;
  assert.deepEqual(await rates('claude-x', (reason) => why.push(reason)), RATES);
  assert.equal(why.length, 2, 'nothing is reported when it works');
  assert.deepEqual(await rates('claude-x'), RATES);
  assert.equal(loads, 3, 'a catalog that loaded is read once');
});

test('a model the catalog does not have is not a failure: no price, nothing reported', async () => {
  const rates = catalogReader(async () => new Map([['claude-x', RATES]]));
  const why: string[] = [];
  assert.equal(await rates('claude-unknown', (reason) => why.push(reason)), undefined);
  assert.deepEqual(why, []);
});

test('the default reader prices a model of the real catalog', async () => {
  const found = await apiListRates('claude-sonnet-5-5');
  assert.ok(found && found.input > 0);
});

const OPUS_55: Rates = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
const OPUS_5: Rates = { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 };
const SONNET_55: Rates = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

const familyCatalog = () => catalogReader(async () => new Map<string, Rates>([
  ['claude-opus-5', OPUS_5],
  ['claude-opus-5-5', OPUS_55],
  ['claude-sonnet-5-5', SONNET_55],
  ['claude-3-5-sonnet-20241022', RATES],
  ['claude-opus-4-20250514', RATES],
]));

test('a model the catalog lacks is priced at the newest model of its family that is not newer than it', async () => {
  const rates = familyCatalog();
  assert.deepEqual(await rates('claude-opus-5-6'), OPUS_55);
  assert.deepEqual(await rates('claude-sonnet-5-6'), SONNET_55);
  assert.deepEqual(await rates('claude-opus-5-7'), OPUS_55, 'a later minor still falls to the newest older one');
  assert.deepEqual(await rates('claude-opus-6'), OPUS_55, 'a new major falls to the newest model of the family');
});

test('a model of the catalog keeps its own price, and a family model is never priced at a newer one', async () => {
  const rates = familyCatalog();
  assert.deepEqual(await rates('claude-opus-5-5'), OPUS_55);
  assert.deepEqual(await rates('claude-opus-5'), OPUS_5, 'the id without a minor is version 5.0, below 5.5');
  assert.equal(await rates('claude-sonnet-5'), undefined, 'the only Sonnet in the catalog is newer than 5.0');
  assert.equal(await rates('claude-opus-4-9'), undefined, 'the catalog has no Opus 4.9 or older that follows the id pattern');
});

test('no model in the family, or an id that is not a family id, is no price and no failure', async () => {
  const rates = familyCatalog();
  const why: string[] = [];
  const skipped = (reason: string) => why.push(reason);
  assert.equal(await rates('claude-haiku-5-6', skipped), undefined);
  assert.equal(await rates('claude-unknown', skipped), undefined);
  assert.equal(await rates('gpt-5', skipped), undefined);
  assert.equal(await rates('claude-opus-5-6-extra', skipped), undefined);
  assert.deepEqual(why, []);
});

test('a catalog that cannot be read still reports why, also for a model priced by its family', async () => {
  const rates = catalogReader(async () => { throw new Error('boom'); });
  const why: string[] = [];
  assert.equal(await rates('claude-opus-5-6', (reason) => why.push(reason)), undefined);
  assert.deepEqual(why, ['boom']);
});
