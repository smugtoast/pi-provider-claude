import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all';
import { apiListRates } from '../src/cost.ts';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeModel, claudeModels, LEARNED_FILE, parseReportedModels, readLearnedModels, writeLearnedModels } from '../src/models.ts';

// Claude Code 2.1.346 keeps adaptive thinking on for these models whatever it is told, so "off" would quietly run at
// the model's default effort (medium). Marked unsupported, pi does not offer it and moves it to the lowest level.
const ALWAYS_THINKING = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5', 'claude-haiku-5-5'];

test('pi does not offer "off" on a model whose thinking Claude Code cannot turn off, and moves it to the lowest level', () => {
  for (const id of ALWAYS_THINKING) {
    const model = claudeModel(id)!;
    assert.ok(!getSupportedThinkingLevels(model).includes('off'), `${id} offers off`);
    assert.notEqual(clampThinkingLevel(model, 'off'), 'off', id);
  }
  assert.equal(clampThinkingLevel(claudeModel('claude-haiku-5-5')!, 'off'), 'low');
});

test('pi still offers "off" on the models whose thinking Claude Code turns off', () => {
  const offering = claudeModels(1_000_000).filter((m) => getSupportedThinkingLevels(m).includes('off')).map((m) => m.id);
  assert.deepEqual(offering, ['claude-opus-5', 'claude-sonnet-5']);
});

// A guard: the API-equivalent cost prices a model by its id in pi-ai's `anthropic` catalog (src/cost.ts), or, when the
// catalog does not list it yet, like a model of its family that it does list; a model of ours with neither would
// silently be priced at 0. Adding a model to models.ts without a price fails here instead. A model Claude Code reports
// that the static list lacks is priced the same way, so the guard covers one too.
const REPORTED_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const reported = (resolvedModel: string, value = 'opus', extra: Record<string, unknown> = {}) => ({
  value, resolvedModel, displayName: value, description: 'Opus 5.7 · For complex work', supportsEffort: true, supportedEffortLevels: REPORTED_LEVELS, supportsAdaptiveThinking: true, supportsThinkingOff: false, ...extra,
});
const learned = (...entries: ReturnType<typeof reported>[]) => parseReportedModels(entries);

test('every model the extension declares, and every one Claude Code could report, has a price: its own in the pi-ai anthropic catalog or a model of its family\'s, the one the API-equivalent cost reads', async () => {
  const catalog = new Map(getBuiltinModels('anthropic').map((m) => [m.id, m.cost]));
  const ids = claudeModels(1_000_000, learned(reported('claude-opus-5-9'), reported('claude-haiku-5-9', 'haiku'))).map((m) => m.id);
  assert.ok(ids.includes('claude-opus-5-9') && ids.includes('claude-haiku-5-9'));
  for (const id of ids) {
    const rates = await apiListRates(id);
    const family = id.split('-')[1];
    // Its own price when the catalog has the model; else the price of one model of its family in the catalog.
    const expected = catalog.has(id) ? [catalog.get(id)] : [...catalog].filter(([other]) => other.startsWith(`claude-${family}-`)).map(([, cost]) => cost);
    assert.ok(expected.length > 0, `no price in the pi-ai catalog for ${id}, nor for a model of its family`);
    assert.ok(expected.some((cost) => JSON.stringify(cost) === JSON.stringify(rates)), `${id}: cost.ts reads a price that is not its own or its family's`);
    assert.ok(rates && rates.input > 0 && rates.output > 0 && rates.cacheRead > 0 && rates.cacheWrite > 0, `${id} is priced at 0`);
  }
});

// ---- the models Claude Code reports (S2-S6, D2) ----

const idsOf = (models: { id: string }[]) => models.map((m) => m.id);
const STATIC = idsOf(claudeModels(1_000_000));

test('S6: with no report the models are the static list, as before', () => {
  assert.deepEqual(idsOf(claudeModels(1_000_000, [])), STATIC);
  assert.deepEqual(claudeModels(1_000_000, []), claudeModels(1_000_000));
  assert.deepEqual(parseReportedModels(undefined), []);
  assert.deepEqual(parseReportedModels({ models: [] }), []);
  assert.deepEqual(parseReportedModels('opus'), []);
});

test('S2: a model Claude Code reports that the static list lacks is offered, by its real id, with the name from its description', () => {
  const models = claudeModels(400_000, learned(reported('claude-opus-5-7')));
  const added = models.find((m) => m.id === 'claude-opus-5-7')!;
  assert.equal(added.name, 'Claude Opus 5.7');
  assert.deepEqual([added.provider, added.contextWindow, added.reasoning, added.input, added.cost], ['claude-subscription', 400_000, true, ['text', 'image'], { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }]);
  assert.equal(claudeModel('claude-opus-5-7', 1_000_000, learned(reported('claude-opus-5-7')))?.id, 'claude-opus-5-7');
  assert.equal(claudeModel('claude-opus-5-7'), undefined, 'not offered without the report');
  // A description that gives no model name falls back to the id.
  assert.equal(claudeModels(1, learned(reported('claude-opus-5-7', 'opus', { description: 'For complex work' }))).find((m) => m.id === 'claude-opus-5-7')!.name, 'claude-opus-5-7');
});

test('S3: the report is merged with the static list: models it no longer names stay, and no id is offered twice', () => {
  // Claude Code 2.1.354 no longer names Opus 5.5 or Sonnet 5.5 (their aliases moved), and names Opus 5.6 under two aliases.
  const report = learned(reported('claude-opus-5-6', 'default'), reported('claude-opus-5-6', 'opus'), reported('claude-opus-5-7', 'preview'));
  const ids = idsOf(claudeModels(1_000_000, report));
  assert.deepEqual([...ids].sort(), [...STATIC, 'claude-opus-5-7'].sort());
  assert.equal(new Set(ids).size, ids.length);
  // A static model keeps its own name and thinking map even when Claude Code reports other ones for it.
  const reportedFable = learned(reported('claude-fable-5-2', 'fable', { description: 'Fable 5.2 · x', supportedEffortLevels: ['low'], supportsThinkingOff: true }));
  assert.deepEqual(claudeModels(1_000_000, reportedFable).find((m) => m.id === 'claude-fable-5-2'), claudeModel('claude-fable-5-2'));
});

test('S4: an alias is never a model id, and what is not a Claude model id is not offered', () => {
  const ids = idsOf(claudeModels(1_000_000, learned(
    reported('claude-opus-5-7', 'opus'), reported('opus', 'default'), reported('claude-opus-5-7[1m]', 'opus[1m]'), reported('gpt-9', 'other'), reported('claude opus', 'x'),
  )));
  assert.deepEqual(ids, [...STATIC, 'claude-opus-5-7']);
  assert.ok(!ids.some((id) => ['opus', 'default', 'sonnet', 'haiku', 'fable'].includes(id)));
});

test('S5: the thinking levels of a learned model come from its supported effort levels and whether it can think off', () => {
  const levels = (models: { id: string }[], id: string) => getSupportedThinkingLevels(models.find((m) => m.id === id)! as any);
  const all = claudeModels(1, learned(
    reported('claude-opus-5-7'),
    reported('claude-sonnet-5-7', 'sonnet', { supportedEffortLevels: ['low', 'medium', 'high'], supportsThinkingOff: true }),
    reported('claude-haiku-5-7', 'haiku', { supportedEffortLevels: ['medium', 'bogus', 7], supportsThinkingOff: false }),
  ));
  assert.deepEqual(levels(all, 'claude-opus-5-7'), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(levels(all, 'claude-sonnet-5-7'), ['off', 'low', 'medium', 'high']);
  assert.deepEqual(levels(all, 'claude-haiku-5-7'), ['medium']);
  assert.deepEqual(all.find((m) => m.id === 'claude-opus-5-7')!.thinkingLevelMap, { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' });
  assert.equal(clampThinkingLevel(all.find((m) => m.id === 'claude-opus-5-7')!, 'off'), 'low');
});

test('D2: the model of the `default` alias comes first; learned models follow the static ones; without a default the static order stays', () => {
  const ids = (report: ReturnType<typeof learned>) => idsOf(claudeModels(1, report));
  assert.deepEqual(ids(learned(reported('claude-opus-5-7', 'default'))), ['claude-opus-5-7', ...STATIC]);
  assert.deepEqual(ids(learned(reported('claude-sonnet-5-5', 'default'))), ['claude-sonnet-5-5', ...STATIC.filter((id) => id !== 'claude-sonnet-5-5')]);
  assert.deepEqual(ids(learned(reported('claude-opus-5-7', 'opus'))), [...STATIC, 'claude-opus-5-7']);
  assert.deepEqual(ids(learned(reported('claude-opus-5-6', 'default'))), STATIC);
});

test('S6: entries that are not what Claude Code sends are ignored, the good ones kept', () => {
  const good = reported('claude-opus-5-7');
  const parsed = parseReportedModels([good, null, 'x', 4, {}, { resolvedModel: 'claude-opus-5-8' }, { value: 'v', resolvedModel: 12 }, { ...good, resolvedModel: 'claude-opus-5-8', supportedEffortLevels: 'low' }]);
  assert.deepEqual(parsed.map((m) => m.resolvedModel), ['claude-opus-5-7', 'claude-opus-5-8']);
  assert.deepEqual(parseReportedModels(Array.from({ length: 500 }, (_, i) => reported(`claude-opus-6-${i}`))).length, 50, 'a list is capped');
});

// ---- the cache of the last report (D4) ----

const roots: string[] = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
const folder = () => { const r = mkdtempSync(join(tmpdir(), 'ppc-models-')); roots.push(r); return r; };

test('D4: the last report is kept in the data folder as model metadata only, and read back as it was', () => {
  const dir = folder();
  assert.deepEqual(readLearnedModels(dir), [], 'no file is no models');
  const account = { account: { email: 'someone@example.invalid' }, stored_login_organization_uuid: '00000000-0000-4000-8000-000000000002' };
  writeLearnedModels(dir, learned(reported('claude-opus-5-7', 'default', account), reported('claude-sonnet-5-7', 'sonnet')));
  assert.deepEqual(readdirSync(dir), [LEARNED_FILE], 'one file, no temporary file left');
  const text = readFileSync(join(dir, LEARNED_FILE), 'utf8');
  assert.ok(!text.includes('someone@example.invalid') && !text.includes('00000000-0000-4000-8000'), 'no account data');
  assert.deepEqual(readLearnedModels(dir).map((m) => [m.value, m.resolvedModel]), [['default', 'claude-opus-5-7'], ['sonnet', 'claude-sonnet-5-7']]);
  assert.deepEqual(idsOf(claudeModels(1, readLearnedModels(dir))), claudeModels(1, learned(reported('claude-opus-5-7', 'default'), reported('claude-sonnet-5-7', 'sonnet'))).map((m) => m.id));
});

test('D4, S6: a cache that is missing, not JSON or not a list, or holds bad entries, never breaks the static list', () => {
  const dir = folder();
  for (const text of ['', 'not json', '{"models":"x"}', 'null', '[1,2]', '{"models":[null,{"resolvedModel":3}]}']) {
    writeFileSync(join(dir, LEARNED_FILE), text);
    assert.deepEqual(readLearnedModels(dir), [], text);
  }
  mkdirSync(join(dir, 'sub'));
  assert.deepEqual(readLearnedModels(join(dir, 'sub')), []);
  assert.deepEqual(idsOf(claudeModels(1, readLearnedModels(dir))), STATIC);
});
