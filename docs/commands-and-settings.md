# Commands and settings

Five commands, `/claude-login`, `/claude-logout`, `/claude-status`, `/claude-settings` and `/claude-trace`, and seven settings in the `/claude-settings` menu. The defaults are the ones to keep unless you have a reason: Claude Code context off (smaller requests, no account email sent), Extra usage ask, Web tools on, Context window 400K, Trace off, Idle compaction 200K, API-equivalent cost off.

## Commands

| Command | What it does |
|---|---|
| `/claude-login` | Downloads the pinned Claude Code after you say yes, then signs you in to your Claude subscription; when you are already signed in (after an update), it downloads and asks whether to sign in again: no keeps the sign-in. A sign-in that has run out is renewed without asking. In a session with no model selected it also says to run `/model`. |
| `/claude-logout` | Signs out and removes the extension's Claude Code login, and everything kept per conversation (context notes, saved transcripts, traces), and the shared plan usage (`usage.json`). A Claude Code process of this pi that is still running or exiting keeps nothing afterwards, and no process started before the logout answers another turn: a turn already streaming finishes, and the next one retires it (`process-end` cause `logged-out`) and goes through the sign-in check, so you get the usual not-signed-in message until you sign in again. It also removes `claude-stderr.log`. |
| `/claude-status` | Shows Claude Code's version (and the previous one turns use until the new one is downloaded), whether you are signed in, the [plan usage](plan-usage-and-cost.md#plan-usage-in-claude-status-and-the-footer), the settings, where the plugin was installed from (npm releases, git `main` with its commit, or a folder) and the data folder |
| `/claude-settings` | A menu of the settings with their values: Claude Code context (default off), Extra usage (default ask), Web tools (default on, with the model and effort of each), Context window (default 400K), Trace (default off), Idle compaction (default 200K) and API-equivalent cost (default off) |
| `/claude-trace [all]` | Summarizes this pi session's [diagnostic trace](diagnostics.md#diagnostic-trace): turns, cache usage, new processes and cache breaks with their reasons, call and phase times, one-shot calls, process age and memory, Extra Usage, failed turns with their cause, tool uses, cache plateaus, binary events and cost. With `all`: every session's trace together, and the sessions that lost the most to cache breaks |

In `/claude-settings`, choose a setting, then its value: it is saved and the menu comes back with the new value, until Done or Escape. Extra usage also offers allow-session, which accepts Extra Usage for the current pi session only and saves nothing. Context, Extra usage and Trace apply from the next Claude turn, the web tools and the context window at once, API-equivalent cost from the next Claude turn, and Idle compaction from the end of the next turn (the setting is read again when the wait ends, so turning it off stops a wait that has begun). Trace is off by default; `PI_PROVIDER_CLAUDE_TRACE=1` turns it on whatever the setting says (for subagents, CI or print mode, where there is no menu), and the variable is never passed to Claude Code. Without a UI (print mode), `/claude-settings` prints the settings.

## The Claude Code context switch

Off (the default), pi's system prompt replaces Claude Code's. On (in `/claude-settings`), Claude Code keeps its own system prompt and pi's is added after it.

**What turning it on costs.** Measured by the [benchmark](../bench/results/2026-12-18.md) (first request of a short conversation, 2026-12-18; Gentle Shell shows the same differences): the system prompt grows from 2,418 to 7,008 bytes (+4,590) and the messages from 1,195 to 1,882 bytes (+687) in pi, and the account email is sent. With it off, no request body carried the email (0 of 3); with it on, all did (3 of 3). The menu text says the same in one line.

Claude Code puts your account's email in front of each conversation, for commit authorship. Off, the extension removes it from its Claude Code config before Claude Code starts (and does not start it when it cannot: see [Data and privacy](data-and-privacy.md#credentials-and-network)), so the model does not see it (signing in again writes it back, and the next start removes it). On, Claude Code keeps it. The web tools follow the same setting.

The saved transcript of a conversation (see [Where the cache is not read](how-it-works.md#where-the-cache-is-not-read)) holds what Claude Code added to it, your email among it when the context was on. It is therefore resumed only with the same setting it was saved with: after you switch Claude Code context on or off, the next new process of a conversation rebuilds it from pi's messages (`nativeMiss: context-changed` in the trace, which `/claude-trace` shows as `rebuilt: context-changed`) and the cache is written again once, rather than the other setting's notes reaching the model.

## Models

pi offers the models in the extension's own list (`src/models.ts`) and the ones the pinned Claude Code reports. Each Claude Code process, when it starts, answers `initialize` with the models it serves (an alias such as `opus` or `default`, the real model id it resolves to, the effort levels the model takes and whether its thinking can be turned off). A model whose real id (`claude-opus-5-7`) the list lacks is added with that id, so a Claude Code update that serves a new model brings it to pi without a change here. The list is only ever added to, across reports as well as against the extension's own list: a model Claude Code stops naming (it moved `opus` and `sonnet` to 5.6 in 2.1.354) stays offered, so a model you selected keeps working after a release stops naming it, and no id is offered twice. When a later report names a model again, its newest levels and name replace the kept ones. Claude Code is always started with the real id, never the alias, so a conversation does not change model when a release moves an alias. The model of Claude Code's `default` alias comes first, as pi takes the first model when none is set; that comes from the latest report only, so an older `default` model stays offered but no longer first.

A model learned this way gets its thinking levels from what Claude Code reports: the levels it lists, "off" only when it reports that thinking can be turned off, and never "minimal". A model that lists no level and cannot turn thinking off is offered with no thinking levels (only "off"), and Claude Code is given no effort for it. Its name is the one in Claude Code's description ("Claude Opus 5.7"), or its id when the description has none. With the API-equivalent cost on, it is priced like the newest model of its family in the extension's price table that is not newer ([Plan usage and cost](plan-usage-and-cost.md#api-equivalent-cost)).

pi offers the new model once a process has started (the first turn after the update), without a restart: the provider is registered again, as for a change of the context window. Every report is merged into `models.json` ([What the extension keeps](data-and-privacy.md)), at most 50 models (the oldest ones a report does not name go first), so the next pi offers those models at once. The file is written only when a report changes it, and the provider is registered again only when the offered list changes. If the report is missing, empty or cannot be read, the list stays as the extension declares it.

## The context window

The models accept 1M tokens. pi compacts the conversation when it nears the window the models declare (by `compaction.reserveTokens`, 16,384 tokens by default), and Claude Code's own compaction is off, so pi owns it.

pi's thinking level is sent as Claude Code's effort, with the same levels pi offers for these models through Anthropic's API. Opus 5.6, Opus 5.5, Sonnet 5.6, Sonnet 5.5, Fable and Haiku 5.5 always think with Claude Code (the API or Claude Code does not turn it off), so pi does not offer "off" for them and uses `low` instead; Opus 5 and Sonnet 5 offer it. Changing the level mid-conversation works, but Claude Code sends it as a new request setting, so the cached conversation is written again once.

- `400K` (the default) declares 400,000 tokens, so pi compacts near 400K, as Claude Code does on 1M models since 2.1.334.
- `1M` declares the models' full window, so pi compacts near 1M.

A change applies at once, to the running session too, and every later session and subagent starts with it.

## Where the other settings are described

Extra usage: [Plan usage, Extra Usage and cost](plan-usage-and-cost.md#the-extra-usage-brake). Web tools: [Web tools](web-tools.md). Idle compaction: [Idle compaction](idle-compaction.md). API-equivalent cost: [Plan usage, Extra Usage and cost](plan-usage-and-cost.md#api-equivalent-cost). Trace: [Diagnostics](diagnostics.md).
