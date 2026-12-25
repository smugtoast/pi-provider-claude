// The extension in a real pi: `PI_CLI` names a pi CLI (its dist/bundle/cli.js, run with the runtime of this test) or `PI_BIN` a
// standalone pi executable (pi's release archives, built with Bun), and the test loads the extension there with -e, lists its
// models and runs a turn whose answer calls pi's `read` tool, against the fake Claude Code in a throwaway home. Skipped without
// either; CI runs it on the oldest, dev and newest pi it supports, and on the newest standalone one.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { scriptTest as test } from '../fixtures/platform.ts';
import { until } from '../fixtures/until.ts';
import { isAlive } from '../../src/process-tree.ts';
import { promisify } from 'node:util';
import { CLAUDE_CODE_VERSION } from '../../src/env.ts';

const run = promisify(execFile);
const { PI_CLI: cli, PI_BIN: bin } = process.env;
/** The command that starts pi, and its first arguments. */
const [command, ...first] = bin ? [bin] : cli ? [process.execPath, cli] : [];
const root = join(import.meta.dirname, '..', '..');

/** A throwaway home with the fake as the pinned binary, signed in, following `script`; and the environment for pi there. */
function install(home: string, script: unknown[]) {
  const data = join(home, 'data');
  const claudeDir = join(data, 'bin', CLAUDE_CODE_VERSION);
  mkdirSync(claudeDir, { recursive: true });
  mkdirSync(join(data, 'claude-code'), { recursive: true });
  // The pinned binary's place holds the fake: it answers --version like Claude Code and runs the scripted turn.
  writeFileSync(join(claudeDir, 'claude'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${CLAUDE_CODE_VERSION} (Claude Code)"; exit 0; fi\nexec "${process.execPath}" "${join(root, 'test', 'fixtures', 'fake-claude.mjs')}" "$@"\n`);
  chmodSync(join(claudeDir, 'claude'), 0o700);
  writeFileSync(join(data, 'claude-code', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fake-not-real' } }), { mode: 0o600 });
  writeFileSync(join(data, 'claude-code', 'script.json'), JSON.stringify(script));
  const env = { ...process.env, HOME: home, TMPDIR: home, PI_PROVIDER_CLAUDE_DATA: data, GENTLE_SHELL_PREFIX: '', GENTLE_PI_CONFIG_HOME: '', GENTLE_SHELL_CONFIG_HOME: '' };
  return { data, env };
}

test('a real pi loads the extension, lists its models and runs a turn with a tool call', { skip: !command && 'neither PI_CLI nor PI_BIN is set', timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'ppc-e2e-'));
  try {
    const { env } = install(home, [{ steps: [{ toolCalls: [{ name: 'read', args: { path: 'package.json' } }] }, { text: 'TOOL-TURN-OK' }] }]);
    // stdin is closed at once: in print mode pi reads piped input before it answers.
    const pi = (...args: string[]) => {
      const running = run(command!, [...first, '-ne', '-e', './src/extension.ts', ...args], { cwd: root, env, timeout: 90_000 });
      running.child.stdin?.end();
      return running;
    };

    const models = (await pi('--list-models')).stdout;
    for (const id of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) assert.match(models, new RegExp(`claude-subscription\\s+${id}\\b`));

    const turn = await pi('--model', 'claude-subscription/claude-opus-5-5', '-p', 'read package.json');
    assert.match(turn.stdout, /TOOL-TURN-OK/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a real pi: cancelling while a tool runs leaves no Claude Code waiting for it', { skip: !command && 'neither PI_CLI nor PI_BIN is set', timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'ppc-e2e-'));
  const { data, env } = install(home, [{ steps: [{ toolCalls: [{ name: 'bash', args: { command: 'exec sleep 60' } }] }] }]);
  const pi = spawn(command!, [...first, '--mode', 'rpc', '-ne', '-e', './src/extension.ts', '--model', 'claude-subscription/claude-opus-5-5'], { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const events: string[] = [];
  createInterface({ input: pi.stdout }).on('line', (line) => { try { events.push(JSON.parse(line).type); } catch { /* not an event */ } });
  try {
    pi.stdin.write(`${JSON.stringify({ type: 'prompt', message: 'go' })}\n`);
    await until(() => events.includes('tool_execution_start'), 'the tool to start', 60_000);
    pi.stdin.write(`${JSON.stringify({ type: 'abort' })}\n`);
    const claude = JSON.parse(readFileSync(join(data, 'claude-code', 'log.jsonl'), 'utf8').split('\n')[0]!).pid as number;
    await until(() => !isAlive(claude), 'the process of the cancelled turn to end');
    assert.equal(pi.exitCode, null, 'with pi still running');
  } finally {
    const exited = new Promise((resolve) => pi.once('exit', resolve));
    pi.kill('SIGKILL');
    await exited;
    rmSync(home, { recursive: true, force: true });
  }
});
