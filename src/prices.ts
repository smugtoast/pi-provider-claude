// Anthropic's API list price of each Claude model, in US dollars per million tokens: what the API-equivalent cost reads
// (see cost.ts). The extension ships this table and never reads pi-ai's catalog for it. A 1-hour cache write is not a
// column: it costs twice the input price, which is pi-ai's arithmetic. `tiers` holds the price of a request whose input,
// cache reads and cache writes together are over `inputTokensAbove`.
//
// Every model of the static list in models.ts has a row (test/models.test.ts). A model Claude Code reports that has no
// row is priced like the newest model of its family that has one and is not newer than it (see cost.ts), and the
// conformance run compares every price with what the pinned Claude Code computes (see docs/maintaining.md).
import type { Model } from '@earendil-works/pi-ai';

export type Rates = Model<string>['cost'];

export const PRICES: Readonly<Record<string, Rates>> = {
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': {
    input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125,
    tiers: [{ inputTokensAbove: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }],
  },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};
