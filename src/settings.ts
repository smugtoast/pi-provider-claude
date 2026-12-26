// The extension's own settings, in its data folder. They are read again on every new Claude process and every turn, so
// a change applies from the next Claude turn.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFORT_LEVELS, MODEL_ID, type Effort } from './models.ts';

export interface ClaudeSettings {
  /** Keep Claude Code's own system prompt and add pi's to it, instead of replacing it (default false: pi's replaces it). */
  claudeCodeContext: boolean;
  /** Whether the model sees the web tools, `claude_web_search` and `claude_web_fetch` (default true). */
  webTools: boolean;
  /**
   * The context window the models declare to pi, which compacts the conversation when it nears it (pi's
   * `compaction.reserveTokens` before it). `400k` (default) is Claude Code's own auto-compact window on 1M models since
   * 2.1.334; `1m` is the models' whole window. Claude Code's compaction stays off either way: pi owns it.
   */
  contextWindow: ContextWindow;
  /**
   * Record why warm processes are continued, started or retired and each turn's cache usage, in the data folder's `trace`
   * (default false; absent reads as off). `PI_PROVIDER_CLAUDE_TRACE=1` turns it on whatever this says.
   */
  trace?: boolean;
  /**
   * Whether, and from how many tokens, a long conversation left idle on this provider is summarized shortly before its
   * 1-hour prompt cache expires, asked as a continuation of the cached conversation (default `200k`, as Claude Code's
   * `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`; absent reads as the default). See `src/idle-compaction.ts`.
   */
  idleCompaction?: IdleCompaction;
  /**
   * Price each turn's `usage.cost` (and each web call's) at Anthropic's API list price for the same model, from the
   * extension's own table (prices.ts): an API-equivalent estimate, not what the subscription bills (default false: cost
   * stays 0; absent reads as off).
   */
  apiCost?: boolean;
  /** What `claude_web_search` runs on; absent (the default) is `WEB_MODEL` (web/web.ts) with no effort sent. */
  webSearch?: WebRun;
  /** The same for `claude_web_fetch`. */
  webFetch?: WebRun;
}

/** The model of a web tool's runs and the effort sent for it; without `effort` none is sent and Claude Code uses its own. */
export interface WebRun { model: string; effort?: Effort }

/** `webSearch` and `webFetch` as saved: a missing or odd model leaves the setting out (the default), an odd effort is dropped. */
const webRuns = (saved: { webSearch?: unknown; webFetch?: unknown } | null | undefined): Pick<ClaudeSettings, 'webSearch' | 'webFetch'> => {
  const read = (value: unknown): WebRun | undefined => {
    const { model, effort } = (value ?? {}) as { model?: unknown; effort?: unknown };
    if (typeof model !== 'string' || !MODEL_ID.test(model)) return undefined;
    return { model, ...((EFFORT_LEVELS as readonly unknown[]).includes(effort) ? { effort: effort as Effort } : {}) };
  };
  const webSearch = read(saved?.webSearch), webFetch = read(saved?.webFetch);
  return { ...(webSearch ? { webSearch } : {}), ...(webFetch ? { webFetch } : {}) };
};

export const CONTEXT_WINDOWS = ['400k', '1m'] as const;
export type ContextWindow = (typeof CONTEXT_WINDOWS)[number];
export const CONTEXT_WINDOW_TOKENS: Record<ContextWindow, number> = { '400k': 400_000, '1m': 1_000_000 };
const contextWindow = (value: unknown): ContextWindow => value === '1m' ? '1m' : '400k';

export const IDLE_COMPACTIONS = ['off', '100k', '200k', '300k'] as const;
export type IdleCompaction = (typeof IDLE_COMPACTIONS)[number];
/** The context size from which each value compacts an idle conversation. */
export const IDLE_COMPACTION_TOKENS: Record<Exclude<IdleCompaction, 'off'>, number> = { '100k': 100_000, '200k': 200_000, '300k': 300_000 };
const idleCompaction = (value: unknown): IdleCompaction => (IDLE_COMPACTIONS as readonly unknown[]).includes(value) ? value as IdleCompaction : '200k';

const FILE = 'settings.json';

/** The settings in `dataDir`; missing or unreadable settings are the defaults. */
export function readClaudeSettings(dataDir: string): ClaudeSettings {
  try {
    const saved = JSON.parse(readFileSync(join(dataDir, FILE), 'utf8'));
    return { claudeCodeContext: saved?.claudeCodeContext === true, webTools: saved?.webTools !== false, contextWindow: contextWindow(saved?.contextWindow), trace: saved?.trace === true, idleCompaction: idleCompaction(saved?.idleCompaction), apiCost: saved?.apiCost === true, ...webRuns(saved) };
  } catch {
    return { claudeCodeContext: false, webTools: true, contextWindow: '400k', trace: false, idleCompaction: '200k', apiCost: false };
  }
}

/** Saves the settings in `dataDir` (which must exist), readable by the owner only. */
export function writeClaudeSettings(dataDir: string, settings: Pick<ClaudeSettings, 'claudeCodeContext'> & Partial<Pick<ClaudeSettings, 'webTools' | 'contextWindow' | 'trace' | 'idleCompaction' | 'apiCost' | 'webSearch' | 'webFetch'>>): void {
  save(dataDir, { claudeCodeContext: settings.claudeCodeContext, webTools: settings.webTools !== false, contextWindow: contextWindow(settings.contextWindow), trace: settings.trace === true, idleCompaction: idleCompaction(settings.idleCompaction), apiCost: settings.apiCost === true, ...webRuns(settings) });
}

function save(dataDir: string, saved: object): void {
  const temp = join(dataDir, `.${FILE}.${process.pid}`);
  writeFileSync(temp, JSON.stringify(saved) + '\n', { mode: 0o600 });
  renameSync(temp, join(dataDir, FILE));
}

/**
 * The `extraUsage` mode an earlier version saved, when it stopped or asked (`strict` or `ask`). The key is taken out of the
 * file, except for one of those with `keep`: the caller could not be sure the owner sees it.
 */
export function formerExtraUsage(dataDir: string, keep: boolean): 'strict' | 'ask' | undefined {
  try {
    const { extraUsage, ...rest } = JSON.parse(readFileSync(join(dataDir, FILE), 'utf8'));
    if (extraUsage === undefined) return undefined;
    const stopped = extraUsage === 'strict' || extraUsage === 'ask' ? extraUsage : undefined;
    if (!stopped || !keep) try { save(dataDir, rest); } catch { /* told again next time */ }
    return stopped;
  } catch {
    return undefined;
  }
}
