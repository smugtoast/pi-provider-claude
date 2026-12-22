// The models this provider serves: Claude Code's current models in pi-ai's
// Model shape. The thinking-level maps are pi-ai's for the same Anthropic models (1.5.2 to
// 1.10), so pi offers the same levels: `off: null` where thinking cannot be turned off, and pi moves "off" up to `low`.
//
// Claude Code also reports its own models in the `initialize` response (`models`): the ones it names that this list lacks
// are offered too (see `claudeModels`), so a Claude Code update brings its new models without a change here. The static
// list below is never replaced by that report: a model Claude Code stops naming stays offered. The reports accumulate too
// (`mergeReportedModels`): a model learned from one report stays offered when a later report no longer names it.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Model } from '@earendil-works/pi-ai';
import { API_ID, PROVIDER_ID } from './env.ts';

type Entry = { id: string; name: string; thinkingLevelMap: Model<string>['thinkingLevelMap']; reasoning?: false };

// Opus 5.6 first (Claude Code 2.1.354's default): pi takes the first model when none is set (as Gentle Shell's subagents without a route do).
const ENTRIES: Entry[] = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', thinkingLevelMap: { off: null, xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', thinkingLevelMap: { off: null, xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  // pi-ai offers "off" here (the API takes it), but Claude Code 2.1.346 keeps thinking on, so it would run at medium.
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-fable-5', name: 'Claude Fable 5', thinkingLevelMap: { off: null, xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-opus-5', name: 'Claude Opus 5', thinkingLevelMap: { xhigh: 'xhigh', max: 'max' } },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', thinkingLevelMap: { xhigh: 'xhigh', max: 'max' } },
];

/**
 * The subscription is billed by plan, not per token, so every cost is 0 and pi shows tokens without a price. No
 * `promptCache` is declared: pi would otherwise send cache-warming requests, each a real turn on the plan.
 */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/**
 * What Claude Code says of one model in `initialize.models`, cut down to what the extension uses (nothing of the account is in
 * it). `value` is Claude Code's alias (`opus`, `default`), `resolvedModel` the real model id; only the real id is ever offered.
 */
export type ReportedModel = { value: string; resolvedModel: string; description: string; supportedEffortLevels: string[]; supportsThinkingOff: boolean };

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];
/** A real Claude model id: `claude-opus-5-6`, `claude-sonnet-4-5-20250929`. An alias (`opus`) or a variant (`opus[1m]`) is not one. */
export const MODEL_ID = /^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The most models read from a report or the cache, and the longest text kept of one: Claude Code names a handful. */
const MAX_REPORTED = 50;
const MAX_TEXT = 200;

/** The usable entries of `initialize.models` (or of the cache); anything that is not what Claude Code sends is dropped, never thrown on. */
export function parseReportedModels(raw: unknown): ReportedModel[] {
  const list = Array.isArray(raw) ? raw : (raw as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return [];
  const found: ReportedModel[] = [];
  for (const item of list) {
    if (found.length >= MAX_REPORTED) break;
    const e = item as Partial<Record<keyof ReportedModel, unknown>> | null;
    if (!e || typeof e !== 'object' || typeof e.value !== 'string' || typeof e.resolvedModel !== 'string') continue;
    const levels = Array.isArray(e.supportedEffortLevels) ? e.supportedEffortLevels : [];
    found.push({
      value: e.value.slice(0, MAX_TEXT), resolvedModel: e.resolvedModel.slice(0, MAX_TEXT),
      description: typeof e.description === 'string' ? e.description.slice(0, MAX_TEXT) : '',
      supportedEffortLevels: EFFORT_LEVELS.filter((level) => levels.includes(level)),
      supportsThinkingOff: e.supportsThinkingOff === true,
    });
  }
  return found;
}

/** "Opus 5.6 · For complex work" as "Claude Opus 5.6"; the id when the description does not start with a model name. */
const nameOf = (r: ReportedModel): string => {
  const name = /^([A-Za-z]+ \d+(?:\.\d+)*)(?: ·|$)/.exec(r.description)?.[1];
  return name ? `Claude ${name}` : r.resolvedModel;
};

/**
 * pi's levels for a learned model: those Claude Code lists, "off" only when it can think off, and never "minimal" (as for every model
 * here). A model that lists no level and cannot think off would leave pi no level to offer (and pi would still send "medium" as an
 * effort the model may not take), so it declares no reasoning: pi offers only "off" and Claude Code is given no effort, which is
 * the one safe choice when nothing is known about what the model takes. A model that can think off keeps its single "off".
 */
const levelMapOf = (r: ReportedModel): Pick<Entry, 'thinkingLevelMap' | 'reasoning'> => ({
  thinkingLevelMap: {
    ...(r.supportsThinkingOff ? {} : { off: null }), minimal: null,
    low: r.supportedEffortLevels.includes('low') ? 'low' : null, medium: r.supportedEffortLevels.includes('medium') ? 'medium' : null, high: r.supportedEffortLevels.includes('high') ? 'high' : null,
    ...(r.supportedEffortLevels.includes('xhigh') ? { xhigh: 'xhigh' } : {}), ...(r.supportedEffortLevels.includes('max') ? { max: 'max' } : {}),
  },
  ...(r.supportsThinkingOff || r.supportedEffortLevels.length ? {} : { reasoning: false as const }),
});

/**
 * The static entries, then the reported models whose real id they lack, one entry per id; the model of Claude Code's `default`
 * alias first when it is among them (pi takes the first model when none is set). A static entry keeps its own name and levels.
 */
const merged = (reported: readonly ReportedModel[]): Entry[] => {
  const entries = [...ENTRIES];
  for (const r of reported) {
    if (MODEL_ID.test(r.resolvedModel) && !entries.some((e) => e.id === r.resolvedModel)) entries.push({ id: r.resolvedModel, name: nameOf(r), ...levelMapOf(r) });
  }
  // Only when the report names a `default` whose model is offered, and it is not already first, does the order change.
  const defaultId = reported.find((r) => r.value === 'default')?.resolvedModel;
  const defaultEntry = defaultId === undefined ? undefined : entries.find((e) => e.id === defaultId);
  if (!defaultEntry || entries[0] === defaultEntry) return entries;
  return [defaultEntry, ...entries.filter((e) => e !== defaultEntry)];
};

/** Whether pi would be offered the same models, in the same order, with the same names and thinking levels, for the two reports. */
export const sameOffered = (a: readonly ReportedModel[], b: readonly ReportedModel[]): boolean => {
  const ea = merged(a), eb = merged(b);
  return ea.length === eb.length && ea.every((e, i) => e.id === eb[i]!.id && e.name === eb[i]!.name && e.reasoning === eb[i]!.reasoning && JSON.stringify(e.thinkingLevelMap) === JSON.stringify(eb[i]!.thinkingLevelMap));
};

/**
 * The models kept after `latest`, a process's report, joins `kept`, those of the reports before: every id `latest` names takes
 * its metadata; an id only `kept` names stays, so a model a release stops naming is still offered. The `default` alias is the
 * latest report's alone: an older `default` entry stays as a model with no alias (its own id), so it no longer comes first.
 * The newest come first and, past the cap, the oldest ids `latest` does not name are dropped. An empty report changes nothing.
 */
export function mergeReportedModels(kept: readonly ReportedModel[], latest: readonly ReportedModel[]): ReportedModel[] {
  if (!latest.length) return [...kept];
  const named = new Set(latest.map((r) => r.resolvedModel));
  const older = new Map<string, ReportedModel>();
  for (const r of kept) {
    if (!named.has(r.resolvedModel) && !older.has(r.resolvedModel)) older.set(r.resolvedModel, r.value === 'default' ? { ...r, value: r.resolvedModel } : r);
  }
  return [...latest, ...older.values()].slice(0, MAX_REPORTED);
}

/** The file in the data folder that keeps every model reported so far (`mergeReportedModels`), as metadata only, so a pi that starts later offers them at once. */
export const LEARNED_FILE = 'models.json';

/** The models kept in `dataDir`; none when the file is missing or unreadable. */
export function readLearnedModels(dataDir: string): ReportedModel[] {
  try { return parseReportedModels(JSON.parse(readFileSync(join(dataDir, LEARNED_FILE), 'utf8'))); } catch { return []; }
}

/** Keeps `models` in `dataDir` (made if missing), private to the owner, written whole and renamed into place. It throws when it cannot write; no temporary file is left. */
export function writeLearnedModels(dataDir: string, models: readonly ReportedModel[]): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const temp = join(dataDir, `.${LEARNED_FILE}.${process.pid}`);
  try {
    writeFileSync(temp, JSON.stringify({ models }) + '\n', { mode: 0o600 });
    renameSync(temp, join(dataDir, LEARNED_FILE));
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}

/**
 * The models, declaring `contextWindow` tokens: pi compacts the conversation when it nears that. `reported` is what Claude Code
 * named in `initialize` (see `parseReportedModels`): its models the static list lacks are added, and none is taken away.
 */
export const claudeModels = (contextWindow: number, reported: readonly ReportedModel[] = []): Model<string>[] => merged(reported).map((e) => ({
  id: e.id,
  name: e.name,
  api: API_ID,
  provider: PROVIDER_ID,
  // No HTTP endpoint: the pinned Claude Code binary is the transport.
  baseUrl: '',
  reasoning: e.reasoning ?? true,
  thinkingLevelMap: e.thinkingLevelMap,
  input: ['text', 'image'],
  cost: NO_COST,
  contextWindow,
  maxTokens: 128_000,
}));

/** The efforts Claude Code takes for `model`: a level its map leaves out is offered up to `high`, as pi reads the map; none when it does not reason. */
export const effortsOf = (model: Model<string>): Effort[] => !model.reasoning ? [] : EFFORT_LEVELS.filter((level) => {
  const mapped = model.thinkingLevelMap?.[level];
  return level === 'xhigh' || level === 'max' ? typeof mapped === 'string' : mapped !== null;
});

export const claudeModel = (id: string, contextWindow = 1_000_000, reported: readonly ReportedModel[] = []): Model<string> | undefined => claudeModels(contextWindow, reported).find((m) => m.id === id);
