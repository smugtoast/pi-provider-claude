# Plan usage, Extra Usage and cost

What a turn counts against, how to see it, what you are told when Anthropic bills it to Extra Usage instead of your plan, and the optional API-equivalent price.

## Plan usage in `/claude-status` and the footer

The plan usage reaches you in every pi harness, not only where Gentle Shell's usage panel listens to [the source](gentle-shell.md#plan-usage-in-the-usage-panel-altu).

- **`/claude-status`** shows the plan usage the extension knows, from the same snapshot it gives Gentle Shell's usage source (`UsageTracker.snapshot`, after reading what other sessions of the data folder shared): each limit with its windows' percent and reset time, the Fable limit as its own line, and a reached limit marked. Before anything is known it says "usage arrives with the first response". It prints the same text in the UI (a notification) and in print or RPC text mode (stdout). Like the panel, the numbers are as of the last response. For example:

  ```text
  Claude Code 2.1.352: downloaded
  Signed in: yes
  Plan usage (as of the last response):
    claude: 5h 42% (resets 2026-12-16 14:30), week 18% (resets 2026-12-20 09:00)
    claude-fable-5-2: week 63% (resets 2026-12-21 10:00)
  Claude Code context: off (pi's system prompt replaces Claude Code's)
  ...
  ```

- **A footer status** (`ctx.ui.setStatus`, key `pi-provider-claude`, which pi's footer, Gentle Shell's Integrations and RPC clients show) says what you must act on, in one short chip, and is gone when the state ends. Except for Extra Usage, it shows only while the active model is a `claude-subscription` one: with another provider's model active (or none) it is cleared, and it comes back when you switch to ours (re-read at the next run start, session start, end of run or command):
  - `Claude Code unavailable: run /claude-login`: the pinned Claude Code (and any older one a former pin left) is missing or does not run; a turn or web call that finds it again clears it. `Claude Code updated by another session: restart pi` when another pi session replaced the pin.
  - `Claude: not signed in, run /claude-login`.
  - `Claude: billed to Extra Usage (turn it off at claude.ai/settings/usage)`: see [Extra Usage](#extra-usage). Unlike the other chips it is also shown with another provider's model active, as the web tools run whatever the model; when only those are billed it begins `Claude web tools:`.
  - When none of these holds and the plan usage is known, plain pi shows it as `Claude 5h 42% · week 18%`; inside Gentle Shell the chip never carries it, since its usage bar and `alt+u` panel already do.
  - Nothing is shown when all is fine, and nothing at all without a UI (print mode). The status is cleared when the session ends (`session_shutdown`, which also covers `/new`, `/resume` and a reload).
- **How "inside Gentle Shell" is decided.** pi's event bus gives no answer to an event, so the extension cannot ask whether a listener took the usage source. It treats the usage as shown elsewhere when Gentle Shell's launcher set `PI_PROGRAM_STATUS_APP=gentle-shell` (it sets it for the standalone, bundled and linked launches alike), or as soon as something calls the source's `fetch`, which only a listening harness does (Gentle Shell fetches the moment a source registers for the active provider). A gentle-pi installed as a plain pi package, with no launcher, therefore shows the figure until its first fetch, which happens when `claude-subscription` is the active provider; if another provider is active the chip may show the figure beside Gentle Shell's own bar. Both are harmless.

## Extra Usage

Anthropic can bill a request to Extra Usage (usage credits) instead of your plan: when a plan window is used up and Extra Usage is on, or when it classifies the request as third-party app usage. The extension tells you and advises. It does not stop, ask about or repeat a request because of it, so **the only sure way not to be billed is to turn Extra Usage off at claude.ai/settings/usage**.

Claude Code reports the billing with a response and only when it changes. The extension reads every report, of turns, web calls and idle summaries, also when the answer is refused, breaks off or is cancelled after the report arrived:

- **A warning**, once for each pi session and plan window: "Claude Code billing: requests are billed to Extra Usage (usage credits), not your Claude plan. To be sure you are never billed, turn Extra Usage off at claude.ai/settings/usage." Without a UI it goes to stderr.
- **A footer status and a line in `/claude-status`** for as long as it lasts: until the next report of your turns (or of the web tools, told apart) says the plan again, or the plan window's reset time passes (the footer is redrawn at the next run, session or command).
- **A broken answer.** When a conversation's answer breaks off after it began (the connection was lost, or the API sent an error in the middle of it), Claude Code reports no billing for it. You are warned: "Claude Code billing: the cost of the answer that broke off is not known."
- **A day on your plan** shows nothing of this.

An earlier version had an `extraUsage` setting (`strict`, `ask` or `allow`). It is gone. A saved `strict` or `ask` is told to you once, then taken out of `settings.json`; without a UI it is told on stderr, and kept there and in a Gentle Shell subagent until a session that shows it has told you.

**What the extension cannot see.** No warning means only that nothing was seen, not that nothing was billed:

- The searches and fetches a web call makes inside itself, and a web call that breaks off, is cancelled or times out before its report.
- Claude Code's own retries: a request that failed before its answer began, and the requests it makes by itself after a refusal, a cut or empty answer, an answer that reached its output limit, or calls to a tool pi does not have.
- An answer you cancel, or one cut short because Claude Code or pi was killed, before its report.

A plan that is used up with Extra Usage off is refused by Anthropic: the turn ends with its window and when it resets.

Fast mode is always off. Claude Code says it draws from usage credits, not from your plan, so the extension starts every Claude Code process with `CLAUDE_CODE_DISABLE_FAST_MODE=1`, turns and web tools alike.

A request Anthropic refuses as "out of extra usage" without a plan limit having been reached was classified as Extra Usage. The error says so; the wording of the system prompt can cause it, and turning Claude Code context on in `/claude-settings` may help. A reached plan limit ends the turn with its window and when it resets.

## API-equivalent cost

A subscription is billed by plan, not per token, so by default every turn reports a cost of 0: pi shows tokens with no price, and a harness that sums `usage.cost` (the footer, `/session`, Gentle Shell's session price) shows 0. The pi models are declared at cost 0 and stay so.

Turn on **API-equivalent cost** in `/claude-settings` to see what the same tokens would cost through Anthropic's API. **It is an estimate, not what your subscription bills:** you still pay only the plan, and it is the list price, with no discounts, credits or Extra Usage settled into it.

- **How it is priced.** Each turn's `usage.cost` is its tokens at the API list price of the same model, from the price table the extension ships ([`src/prices.ts`](../src/prices.ts)); it does not read pi's model catalog. Input, output, cache read and cache write are priced per million tokens, with the model's long-context price tier when the turn is over its threshold (Claude Haiku 5.5, above 100,000 input, cache read and cache write tokens), and a 1-hour cache write at twice the input price. The arithmetic is pi-ai's, so `usage.cost` has the same shape as on any Anthropic turn. The declared models keep cost 0, so only the usage of each turn is priced, after it. A list price that changes reaches you with a release of the extension. The table is compared with what the pinned Claude Code computes for every model it reports and every model this extension declares ([Maintaining](maintaining.md#when-the-price-check-fails)).
- **Web tools too.** A `claude_web_search` or `claude_web_fetch` call is a turn on the plan, so with the setting on its usage is priced at the list price of the model the tool runs on (Claude Haiku 5.5 [by default](web-tools.md)), as a conversation turn is (including the 1-hour part of the cache write, which Claude Code reports on the call's result), and the cost is added to the session totals like any other.
- **A model the table lacks takes its family's price.** A release of Claude Code can serve a model before the table has it. It is then priced at the newest model of the same family (`claude-<family>-<major>[-<minor>]`) that the table has and that is not newer than it: a `claude-opus-5-9` would be priced at `claude-opus-5-6`. This is an estimate that can be off when the new model's list price differs; a model the table lists always has its own price.
- **No match, no price.** A model with no such family model in the table is not priced: its cost stays 0, and nothing fails. A test (`test/models.test.ts`) checks that every model this extension declares has a price of its own, so a model added without one fails CI instead of showing cost 0 with the setting on.
- **When it applies.** The setting is read again for every turn and every web call, so a change applies from the next one, with no restart; turns already reported keep the cost they had. Off (the default), or with the key missing from an older `settings.json`, the cost is 0 exactly as before.
