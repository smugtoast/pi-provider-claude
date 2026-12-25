# Troubleshooting

Start with `/claude-status`: it says whether Claude Code is downloaded, whether you are signed in, your plan usage and your settings. The checks below start there.

## First checks

- `/claude-status` shows Claude Code's version, whether you are signed in, the plan usage, the settings and the data folder. A chip in pi's footer says what needs your action: see [Plan usage in `/claude-status` and the footer](plan-usage-and-cost.md#plan-usage-in-claude-status-and-the-footer).
- A turn that ends with "run `/claude-login`" means Claude Code is missing or you are not signed in. Run `/claude-login`.
- "your account email could not be shown to be out of" a file: the message names the file and the remedy; see [Data and privacy](data-and-privacy.md#credentials-and-network).
- A turn that stops with an Extra Usage message: see [The Extra Usage brake](plan-usage-and-cost.md#the-extra-usage-brake).
- Cache reads dropped or turns feel slow: turn on Trace and run `/claude-trace`: see [Diagnostic trace](diagnostics.md#diagnostic-trace).
- Not covered here: [open an issue](https://github.com/smugtoast/pi-provider-claude/issues/new/choose) and never paste credentials, the sign-in file or full conversations.

## "No models available" or "No API key found for the selected model"

When `/claude-status` says you are signed in, the sign-in is fine: the session has no model selected. Run `/model` and choose a `claude-subscription` model. `/login` does not apply to this provider: choosing it there only says it is configured outside pi.

pi can start a session without a model when it picks one before it has checked which providers are configured ([pi issue #8810](https://github.com/earendil-works/pi/issues/8810)). The extension has pi count its provider as configured as soon as it loads. It does not when your `models.json` has a `claude-subscription` entry, so pi can then still start without a model.

## "pi-provider-claude needs a newer pi and was not loaded"

```
pi-provider-claude needs a newer pi and was not loaded. Your pi (version 0.50.1) lacks pi-ai createProvider and pi.registerTool; pi 1.2.0 or later is supported. Update pi with `pi update` (or `gentle-shell update`) and start it again. If pi is already the newest release, report it at https://github.com/smugtoast/pi-provider-claude/issues.
```

pi shows it at startup as an extension error, and nothing of the extension is registered: no provider, tools or commands, and the rest of pi works. When the extension loads, it checks that your pi has every API it calls (the pi-ai values and the extension API methods) and names the ones it lacks, with your pi's version when pi tells it. Update pi to 1.2.0 or later, with `pi update` or, in Gentle Shell, `gentle-shell update`, and start it again. If your pi is the newest release and the message still appears, a pi release removed an API: [open an issue](https://github.com/smugtoast/pi-provider-claude/issues) with the message.

A pi that has these APIs but lacks a later one used by [idle compaction](idle-compaction.md#idle-compaction) (`ctx.isIdle`, `ctx.compact`, `ctx.getContextUsage` or `ctx.sessionManager.getBranch`) loads the extension and warns once, "idle compaction is off because this pi has no ...": only that feature is off until you update pi.
