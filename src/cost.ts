// The optional API-equivalent cost: with `apiCost` on in the settings, a turn's `usage.cost` is its tokens priced at
// Anthropic's API list price for the same model, from the table the extension ships (prices.ts). It is an estimate of what
// the API would have charged; the subscription bills by plan, so it is not what the owner pays. The declared models keep
// cost 0 either way (see models.ts): only the usage of each turn is priced.
// A model without a row (a release of Claude Code can serve one before the table has it) is priced at the newest model of
// its family the table does have, not above it: claude-opus-5-9 at claude-opus-5-6. A row of its own always wins, and a
// family with no such model is not priced. pi-ai only does the arithmetic (`calculateCost`); its catalog is never read.
import * as piAi from '@earendil-works/pi-ai';
import type { Model, Usage } from '@earendil-works/pi-ai';
import { PRICES, type Rates } from './prices.ts';

export type { Rates };

/** A price lookup: `apiListRates`, or another one that tests hand in. */
export type RatesLookup = (modelId: string) => Rates | undefined;

/**
 * `claude-<family>-<major>[-<minor>]` as the family and a comparable version; ids with a date or anything else do not match.
 * The version is `major * 100 + minor`, so a minor has at most two digits: a longer last part is a date (`-20250929`), not a minor.
 */
const parseFamilyId = (id: string): { family: string; version: number } | undefined => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(id);
  return m ? { family: m[1]!, version: Number(m[2]) * 100 + Number(m[3] ?? 0) } : undefined;
};

/** The price of `modelId`: its own in `table`, else the one of the newest model of its family that is not newer than it. */
const ratesOf = (table: ReadonlyMap<string, Rates>, modelId: string): Rates | undefined => {
  const exact = table.get(modelId);
  if (exact) return exact;
  const wanted = parseFamilyId(modelId);
  if (!wanted) return undefined;
  let best: { version: number; rates: Rates } | undefined;
  for (const [id, rates] of table) {
    const found = parseFamilyId(id);
    if (found?.family !== wanted.family || found.version > wanted.version) continue;
    if (!best || found.version > best.version) best = { version: found.version, rates };
  }
  return best?.rates;
};

/** A lookup over a price table, with the family fallback. */
export const ratesReader = (table: ReadonlyMap<string, Rates>): RatesLookup => (modelId) => ratesOf(table, modelId);

/** The API list price per million tokens of the Anthropic model with this id (or of its family's newest older model), or `undefined`. */
export const apiListRates = ratesReader(new Map(Object.entries(PRICES)));

/** `model` as if it were billed by the API at list price; `model` itself when there is no price for it. */
export const withListRates = (model: Model<string>, rates: Rates | undefined): Model<string> => rates ? { ...model, cost: rates } : model;

/** Prices `usage` (a web call's, for example) in place at the API list price of `modelId`; it stays as it is when there is none. */
export function priceAtListRates(usage: Usage, modelId: string): Usage {
  const rates = apiListRates(modelId);
  if (rates) piAi.calculateCost({ cost: rates } as Model<string>, usage);
  return usage;
}
