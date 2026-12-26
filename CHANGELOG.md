# Changelog

## [1.0.0-rc.3](https://github.com/smugtoast/pi-provider-claude/compare/v1.0.0-rc.2...v1.0.0-rc.3) (2026-12-26)


### ⚠ BREAKING CHANGES

* the extraUsage setting (strict, ask, allow) and allow-session are removed: nothing stops or asks any more. Turn Extra Usage off at claude.ai/settings/usage to never be billed.

### Features

* choose the model and effort of each web tool ([#102](https://github.com/smugtoast/pi-provider-claude/issues/102)) ([ac7771f](https://github.com/smugtoast/pi-provider-claude/commit/ac7771f7d03965915315d70680d1fe8554c66179))
* learn the models Claude Code reports in initialize ([#91](https://github.com/smugtoast/pi-provider-claude/issues/91)) ([04b3eae](https://github.com/smugtoast/pi-provider-claude/commit/04b3eae1e43142308db1d9754fb60e5c6f2271ba))
* offer Claude Opus 5.6 and Sonnet 5.6 on Claude Code 2.1.354 ([#90](https://github.com/smugtoast/pi-provider-claude/issues/90)) ([c8fbf06](https://github.com/smugtoast/pi-provider-claude/commit/c8fbf0678e6b105781d1648059df7f78d0e94320))
* price the API-equivalent cost from the extension's own table ([#100](https://github.com/smugtoast/pi-provider-claude/issues/100)) ([5190fbe](https://github.com/smugtoast/pi-provider-claude/commit/5190fbe6f1ae6af44f8c4cb50429a3a83656509f))
* tell about Extra Usage instead of stopping or asking ([#112](https://github.com/smugtoast/pi-provider-claude/issues/112)) ([de1d260](https://github.com/smugtoast/pi-provider-claude/commit/de1d260d18b0e96691848dc81f354549299401c1))
* **trace:** summarize all sessions with /claude-trace all, and tell compactions and false breaks from real ones ([#94](https://github.com/smugtoast/pi-provider-claude/issues/94)) ([ff54102](https://github.com/smugtoast/pi-provider-claude/commit/ff54102453318af50de8d998cc3f0a6785c9538f))


### Bug Fixes

* do not start Claude Code when the account email may still be in its profile ([#111](https://github.com/smugtoast/pi-provider-claude/issues/111)) ([7de05db](https://github.com/smugtoast/pi-provider-claude/commit/7de05dba6c78da6ca12fcc88401f1f84690ef46a))
* end Claude Code when pi is killed or a run is cancelled ([#110](https://github.com/smugtoast/pi-provider-claude/issues/110)) ([43b0cd3](https://github.com/smugtoast/pi-provider-claude/commit/43b0cd328974d051000bdbe13ce714264aadadfa))
* have pi count the provider as configured as soon as it loads ([#104](https://github.com/smugtoast/pi-provider-claude/issues/104)) ([4fa0dd0](https://github.com/smugtoast/pi-provider-claude/commit/4fa0dd0d23a9544565eb5d04d8a394723c64c171))
* **provider:** report the real context size to pi, and close processes left waiting for a tool ([#93](https://github.com/smugtoast/pi-provider-claude/issues/93)) ([153610f](https://github.com/smugtoast/pi-provider-claude/commit/153610f316d609e5d71fd58959a65490ff3732ae))


### Performance Improvements

* **provider:** fingerprint only the new messages of a conversation ([#97](https://github.com/smugtoast/pi-provider-claude/issues/97)) ([2ef8a45](https://github.com/smugtoast/pi-provider-claude/commit/2ef8a4591f18c8cf160ef2f366fd73bfc28b6045))


### Documentation

* number a breaking candidate as the next one of 1.0.0 ([#113](https://github.com/smugtoast/pi-provider-claude/issues/113)) ([0ca227a](https://github.com/smugtoast/pi-provider-claude/commit/0ca227a6af5796f90ecbefad7ffa46701be04603))

## [1.0.0-rc.2](https://github.com/smugtoast/pi-provider-claude/compare/v1.0.0-rc.1...v1.0.0-rc.2) (2026-12-18)


### Features

* name the install channel (npm releases, git main, or a folder) in /claude-status ([#69](https://github.com/smugtoast/pi-provider-claude/issues/69)) ([13380a7](https://github.com/smugtoast/pi-provider-claude/commit/13380a74d1bfab0ac51770a8e16b6d32aaa17d74))
* **trace:** /claude-trace explains cache breaks, new processes, call times and the plan ([#82](https://github.com/smugtoast/pi-provider-claude/issues/82)) ([9d03858](https://github.com/smugtoast/pi-provider-claude/commit/9d038580e2c83bde38a530db9a5f5fd1367fc288))
* **trace:** phase times, one-shot marks, process age and memory, and an extra-usage event ([#79](https://github.com/smugtoast/pi-provider-claude/issues/79)) ([999e7a7](https://github.com/smugtoast/pi-provider-claude/commit/999e7a7490baa9d6a6cae5edd288870b3efc4a01))


### Bug Fixes

* **bench:** see the first words in pi's message_update text delta ([#73](https://github.com/smugtoast/pi-provider-claude/issues/73)) ([09a5100](https://github.com/smugtoast/pi-provider-claude/commit/09a5100c5010558c2fad5449fe30199b9554cb50))
* **provider:** let large pi tool results reach the model whole ([#77](https://github.com/smugtoast/pi-provider-claude/issues/77)) ([585d6f6](https://github.com/smugtoast/pi-provider-claude/commit/585d6f60bae7d28c186a916771e491337a35f973))


### Performance Improvements

* **binary:** concurrent callers in one pi share one record of the binary's use ([#80](https://github.com/smugtoast/pi-provider-claude/issues/80)) ([79462b7](https://github.com/smugtoast/pi-provider-claude/commit/79462b758955e1d6c1776102146437b39efe5ea8))
* keep the answer of claude --version for a binary file across pi starts ([#67](https://github.com/smugtoast/pi-provider-claude/issues/67)) ([8bd8bc4](https://github.com/smugtoast/pi-provider-claude/commit/8bd8bc45d730730b76f98f5af76e39d2c9f3898b))
* **provider:** end the billing wait at Claude Code's control response ([#76](https://github.com/smugtoast/pi-provider-claude/issues/76)) ([6369666](https://github.com/smugtoast/pi-provider-claude/commit/636966676504ef7c958e3e4641641a1d3c78f9e6))
* **provider:** faster canonical and an incremental stop() poll ([#74](https://github.com/smugtoast/pi-provider-claude/issues/74)) ([edf67c8](https://github.com/smugtoast/pi-provider-claude/commit/edf67c8ed042530bc7afde9d927b7315fb3a7c39))
* **provider:** hash only what is new in the history digest ([#75](https://github.com/smugtoast/pi-provider-claude/issues/75)) ([00a4e94](https://github.com/smugtoast/pi-provider-claude/commit/00a4e942eff2128979936af93bfa525cc68eadbd))
* **provider:** keep a process's transcript without holding up pi's event loop ([#81](https://github.com/smugtoast/pi-provider-claude/issues/81)) ([3e0a6bc](https://github.com/smugtoast/pi-provider-claude/commit/3e0a6bc1feb9c6a9e917e9ca90d4b0c51e436d5d))
* **provider:** lighter context and the documented start-up switches ([#78](https://github.com/smugtoast/pi-provider-claude/issues/78)) ([7af2a66](https://github.com/smugtoast/pi-provider-claude/commit/7af2a668ad397fc17fb5c0202dfe2831f24b2690))


### Build System

* **deps:** override semver and minimatch in the dev install; next release 1.0.0-rc.2 ([#87](https://github.com/smugtoast/pi-provider-claude/issues/87)) ([215a47c](https://github.com/smugtoast/pi-provider-claude/commit/215a47c6bfd9d275e1c5efa1fffaeb1ad6a45ce2))

## [1.0.0-rc.1](https://github.com/NotMxx/pi-provider-claude/compare/v0.1.0...v1.0.0-rc.1) (2026-12-17)


### Features

* a model provider for pi and Gentle Shell that uses your own Claude subscription, through the unmodified Claude Code binary ([3372665](https://github.com/NotMxx/pi-provider-claude/commit/3372665c74c654f2c0ec8b5b3ab2325df5fdfe28))
* needs pi 1.2.0 or later ([3372665](https://github.com/NotMxx/pi-provider-claude/commit/3372665c74c654f2c0ec8b5b3ab2325df5fdfe28))
* runs the Claude Code 2.1.348 it pins and downloads itself, and depends on two hidden Claude Code flags, `--system-prompt-snapshot` and `--resume-session-at` ([3372665](https://github.com/NotMxx/pi-provider-claude/commit/3372665c74c654f2c0ec8b5b3ab2325df5fdfe28))
* supports Linux (x64 and arm64) as stable, and macOS and Windows as experimental ([3372665](https://github.com/NotMxx/pi-provider-claude/commit/3372665c74c654f2c0ec8b5b3ab2325df5fdfe28))
* unofficial, not made or endorsed by Anthropic; its use counts against your Claude plan today and Anthropic's policy can change without notice ([3372665](https://github.com/NotMxx/pi-provider-claude/commit/3372665c74c654f2c0ec8b5b3ab2325df5fdfe28))

## 0.1.0

Development before the first public release. Nothing from it was published; the history is in git.
