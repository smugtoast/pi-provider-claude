// Claude Code's usage reports as the owner reads them: the plan limit reached, and Extra Usage (usage credits).
// Conversation turns (provider.ts) and the web tools (web/run.ts) read the same `rate_limit_event`s, so both use this.

/** How Claude Code names its limit windows (`rateLimitType`), as the owner reads them. */
const WINDOWS: Record<string, string> = {
  five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet',
  seven_day_overage_included: 'weekly', overage: 'extra usage',
};

/**
 * One plan window as Claude Code reports it in `unifiedWindows` (2.1.348): `utilization` is the fraction used (1 at the
 * limit, above 1 when usage ran past the cap), `resetsAt` is seconds since the epoch.
 */
export type WindowInfo = { utilization?: number; resetsAt?: number; status?: string; surpassedThreshold?: number };

/** One usage scope as Claude Code 2.1.348 reports it: `utilization` is the fraction used, `resets_at` is seconds since the epoch. */
export type ScopeInfo = { utilization?: number; resets_at?: number; at_limit?: boolean };
/** A scope claimed by the model that made the request, and the other scopes Claude Code knows (an opaque id each). */
export type UsageScopes = { claimed?: ScopeInfo & { usage_scope?: string }; others?: Record<string, ScopeInfo | undefined> };

/** A scope report, read: the scope id, whether the model of the request claimed it, and what was given (the reset in milliseconds). */
export type ScopeReport = { scope: string; claimed: boolean; utilization?: number; resetAt?: number; atLimit?: boolean };

/** The ids Claude Code gives a usage scope: opaque, of letters, digits, `_` and `-`. */
export const SCOPE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** At most this many scopes of one report are read: Claude Code reports a handful, and a report is never trusted for more. */
export const MOST_SCOPES = 8;
const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The usage scopes a report carries (`usageScopes`, Claude Code 2.1.348): first the one the request's own model claimed, then
 * the others, which a request on any other model reports. Only what is well formed is read: an id of letters, digits, `_` and
 * `-`; `utilization` a number of 0 or more (the fraction used), `resets_at` a time, `at_limit` a boolean. A field that is
 * not is left out, never an error, and a report that is no object says nothing.
 */
export function scopeReports(info: RateLimitInfo): ScopeReport[] {
  const scopes: unknown = info?.usageScopes;
  if (!isRecord(scopes)) return [];
  const read = (scope: string, claimed: boolean, raw: unknown): ScopeReport => {
    const r = isRecord(raw) ? raw : {};
    const resetAt = resetTime(r.resets_at);
    return {
      scope, claimed, ...(num(r.utilization) ? { utilization: r.utilization } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}), ...(typeof r.at_limit === 'boolean' ? { atLimit: r.at_limit } : {}),
    };
  };
  const reports: ScopeReport[] = [];
  const mine = scopes.claimed;
  if (isRecord(mine) && typeof mine.usage_scope === 'string' && SCOPE_ID.test(mine.usage_scope)) reports.push(read(mine.usage_scope, true, mine));
  if (isRecord(scopes.others)) {
    for (const [scope, raw] of Object.entries(scopes.others)) {
      if (reports.length >= MOST_SCOPES) break;
      if (SCOPE_ID.test(scope) && !reports.some((r) => r.scope === scope)) reports.push(read(scope, false, raw));
    }
  }
  return reports;
}

export type RateLimitInfo = {
  status?: string; rateLimitType?: string; resetsAt?: number; isUsingOverage?: boolean; overageInUse?: boolean;
  /** The utilization of the window `rateLimitType` names, when Claude Code reports it at the top level. */
  utilization?: number;
  /** Every plan window Claude Code tracks, by `rateLimitType` name (`five_hour`, `seven_day`, ...). */
  unifiedWindows?: Record<string, WindowInfo | undefined>;
  /** The limits that belong to a model (Fable's weekly one) and are not in `unifiedWindows`; see `scopeReports`. */
  usageScopes?: UsageScopes;
};

/**
 * The error a turn ends with when the plan limit is reached: the window, and when it resets in local time. It says
 * "usage limit", which Gentle Shell's subagents read as quota and answer with their fallback model.
 */
export function limitMessage(info: RateLimitInfo): string {
  const window = info.rateLimitType ? WINDOWS[info.rateLimitType] : undefined;
  let text = `Claude subscription usage limit reached${window ? ` (${window} window)` : ''}`;
  const reset = resetTime(info.resetsAt);
  if (reset !== undefined) text += `; it resets at ${localTime(reset)}`;
  return `${text}.`;
}

/** A reported reset time as milliseconds since the epoch: seconds as Claude Code reports it, or milliseconds as they are. */
export const resetTime = (resetsAt: unknown): number | undefined =>
  typeof resetsAt === 'number' && Number.isFinite(resetsAt) ? (resetsAt < 1e12 ? resetsAt * 1000 : resetsAt) : undefined;

const pad = (n: number) => String(n).padStart(2, '0');
/** A time as the owner's local clock reads it: `2026-12-16 14:31`. */
export const localTime = (ms: number) => {
  const at = new Date(ms);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
};

// Extra Usage (usage credits) is told, never stopped or asked about. Claude Code's `isUsingOverage` is set only when a
// plan window is used up and overage is allowed; Anthropic's third-party Extra Usage billing shows only as `overageInUse`
// (the `anthropic-ratelimit-unified-overage-in-use` header, with `rateLimitType: "overage"`), so any of them counts.
export const billedToExtraUsage = (info: RateLimitInfo) =>
  info.overageInUse === true || info.isUsingOverage === true || (info.rateLimitType === 'overage' && info.status !== 'rejected');

/** How every sentence that tells of Extra Usage ends: the plugin cannot see every request. */
const ADVICE = 'To be sure you are never billed, turn Extra Usage off at claude.ai/settings/usage.';
export const EXTRA_USAGE_WARNING = `Claude Code billing: requests are billed to Extra Usage (usage credits), not your Claude plan. ${ADVICE}`;
export const COST_UNKNOWN = `Claude Code billing: the cost of the answer that broke off is not known. ${ADVICE}`;
/** Whose requests a report is of: the turns of pi's conversations (idle summaries too), or the web tools' own runs. */
export type Billed = 'turns' | 'web';
export const extraUsageStatus = (of: Billed) =>
  `Extra Usage: the last report of ${of === 'web' ? 'the web tools' : 'your turns'} says requests are billed to it (usage credits), not your Claude plan. ${ADVICE}`;
/** What an owner whose settings file said `strict` or `ask` is told, once: that nothing stops or asks any more. */
export const removedModeMessage = (mode: string) =>
  `Claude Code billing: the Extra usage setting is gone: pi-provider-claude no longer stops or asks when a request is billed to Extra Usage (yours was ${mode}). ${ADVICE}`;

/**
 * What the owner is told of Extra Usage from Claude Code's reports: once for each pi session and plan window, and that it
 * `lasts` for as long as the newest report says so and its plan window has not reset. The web tools are held apart from the
 * turns: they run on a model of their own, which can have a limit of its own.
 */
export class ExtraUsageNotice {
  private readonly billed = new Map<Billed, number | undefined>();
  private readonly told = new Set<string>();

  /** Takes one report; true when the owner is to be told of it now. */
  record(info: RateLimitInfo, of: Billed, session: string, now: number): boolean {
    if (!billedToExtraUsage(info)) { this.billed.delete(of); return false; }
    const reset = resetTime(info.resetsAt);
    this.billed.set(of, reset !== undefined && reset > now ? reset : undefined);
    const window = JSON.stringify([session, reset ?? info.rateLimitType]);
    if (this.told.has(window)) return false;
    this.told.add(window);
    return true;
  }

  /** What is billed to Extra Usage now: the turns before the web tools. */
  lasts(now: number): Billed | undefined {
    return (['turns', 'web'] as const).find((of) => this.billed.has(of) && now < (this.billed.get(of) ?? Infinity));
  }
}

/** Anthropic's refusal to bill a request it classified as Extra Usage. */
export const EXTRA_USAGE_REJECTION = /out of extra usage|third-party apps now draw from your extra usage|draws? from your usage credits/i;

export const classifiedMessage = (original: string) =>
  'Claude Code billing: Anthropic classified this request as Extra Usage (not plan usage) and refused it, since Extra Usage is ' +
  'off or used up. The wording of the system prompt can cause this; try turning Claude Code context on in /claude-settings (keep ' +
  `Claude Code's own system prompt) or change pi's system prompt. Original error: ${original}`;
