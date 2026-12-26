// Nothing Claude Code started stays behind: not when pi is killed with no chance to clean up, and not when a process ends.
// The stand-in Claude Code is a shell script that, like the real one while a turn runs, does not end when its input does,
// and that starts a `sleep` of its own.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as nodeTest } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isAlive } from '../src/process-tree.ts';
import { ClaudeProcess } from '../src/provider/claude-process.ts';
import { scratch } from './fixtures/scratch.ts';
import { until } from './fixtures/until.ts';

const test = (name: string, fn: () => Promise<void>) =>
  nodeTest(name, { timeout: 30_000, skip: process.platform === 'win32' && 'process groups are POSIX' }, fn);

/**
 * A stand-in that does `then`, and records its pid and its `sleep`'s first, or where `then` has a line `ready`: the test acts
 * as soon as they are there, so what it relies on (a lock taken, a signal ignored) has to be done before.
 */
function standIn(then: string) {
  const root = scratch('ppc-left-');
  const binary = join(root, 'claude');
  const pids = join(root, 'pids');
  writeFileSync(binary, `#!/bin/sh\nsleep 300 >/dev/null 2>&1 &\nslept=$!\nready() { echo "$$ $slept" > '${pids}.new'; mv '${pids}.new' '${pids}'; }\n${/^ready$/m.test(then) ? '' : 'ready\n'}${then}\n`);
  chmodSync(binary, 0o700);
  const started = () => until(() => {
    try { return readFileSync(pids, 'utf8').trim().split(' ').map(Number); } catch { return false; }
  }, 'the stand-in to start');
  return { root, binary, started };
}
/** Ends what a failed test left, by the pids the stand-in recorded. */
const cleanUp = (pids: number[]) => { for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
/** A process with no renewal of the sign-in under way is ended at once: this is that, on a loaded machine. */
const AT_ONCE_MS = 2_000;
const gone = (pids: number[], within = 10_000) => until(() => pids.every((pid) => !isAlive(pid)), `processes ${pids.join(', ')} to be gone`, within);
const launch = (binary: string, root: string) =>
  new ClaudeProcess({ claudePath: binary, env: { PATH: process.env.PATH! }, model: 'm', systemPrompt: 'p', tools: [], cwd: root, runDir: root });
const src = (path: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', 'src', path)).href);

/** A host of its own (as pi is) that runs `code`, so the test can kill it outright. */
function host(root: string, code: string): ChildProcess {
  const file = join(root, 'host.mjs');
  writeFileSync(file, `${code}\nsetInterval(() => {}, 1000);\n`);
  return spawn(process.execPath, [file], { stdio: 'ignore' });
}

async function killedHostLeavesNothing(code: (binary: string, root: string) => string, then = 'exec sleep 300', within = AT_ONCE_MS) {
  const fake = standIn(then);
  const pi = host(fake.root, code(fake.binary, fake.root));
  let pids: number[] = [];
  try {
    pids = await fake.started();
    pi.kill('SIGKILL');
    await gone(pids, within);
  } finally {
    pi.kill('SIGKILL');
    cleanUp(pids);
  }
}

/** pi with one conversation's process, its Claude Code folder `config`. */
const conversation = (binary: string, root: string, config = join(root, 'config')) => `
  import { ClaudeProcess } from ${src('provider/claude-process.ts')};
  new ClaudeProcess({ claudePath: ${JSON.stringify(binary)}, env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: ${JSON.stringify(config)} }, model: 'm', systemPrompt: 'p', tools: [], cwd: ${JSON.stringify(root)}, runDir: ${JSON.stringify(root)} });
`;

test('pi killed outright: the conversation\'s Claude Code and what it started end at once', () => killedHostLeavesNothing(conversation));

test('pi killed outright: a web run\'s Claude Code and what it started end too', () => killedHostLeavesNothing((binary, root) => `
  import { claudeRunner } from ${src('web/run.ts')};
  import { dataPaths } from ${src('env.ts')};
  claudeRunner(dataPaths(${JSON.stringify(join(root, 'data'))}), async () => ${JSON.stringify(binary)}, () => true)({ prompt: 'p', system: 's', model: 'm' }).catch(() => {});
`));

// With its input closed Claude Code goes on: it answers a waiting tool call by itself and asks the API again. So it is ended
// at once, except while it renews the sign-in: a renewal cut short can lose the sign-in. As Claude Code 2.1.358 does, the
// stand-in marks a renewal with a lock folder in its config folder and a file there that names its pid.
/** Takes the lock as the process `holder`, then, once its input ends, renews for `seconds`, records it, and goes on. */
const renews = (seconds: number, done: string, holder = '$$') => `lock="$CLAUDE_CONFIG_DIR/.oauth_refresh.lock"
mkdir -p "$lock" && printf '{"pid":%s,"procStart":"1"}' ${holder} > "$lock.owner"
ready
cat >/dev/null
sleep ${seconds} && echo ok > '${done}'
rm -f "$lock.owner"; rmdir "$lock"
exec sleep 300`;

for (const seconds of [1, 2.5, 6]) {
  test(`pi killed outright: a renewal of ${seconds} s under way is not cut, and Claude Code is ended as soon as it is over`, async () => {
    const done = join(scratch('ppc-renew-'), 'done');
    await killedHostLeavesNothing(conversation, renews(seconds, done), (seconds * 1000) + AT_ONCE_MS);
    assert.equal(readFileSync(done, 'utf8'), 'ok\n');
  });
}

test('pi killed outright: a renewal that does not end is waited for about 10 s, then ended even if it ignores SIGTERM', async () => {
  const done = join(scratch('ppc-renew-'), 'done');
  const started = Date.now();
  await killedHostLeavesNothing(conversation, `trap '' TERM\n${renews(300, done)}`, 16_000);
  assert.ok(Date.now() - started >= 9_000, 'it was waited for');
});

test('pi killed outright: a program that ignores SIGTERM and renews nothing is ended at once', () => killedHostLeavesNothing(conversation, `trap '' TERM\nready\nexec sleep 300`));

test('pi killed outright: a renewal under way in a config folder whose path has a space is not cut', async () => {
  const done = join(scratch('ppc-renew-'), 'done');
  await killedHostLeavesNothing((binary, root) => conversation(binary, root, join(root, 'config folder')), renews(1, done), 1_000 + AT_ONCE_MS);
  assert.equal(readFileSync(done, 'utf8'), 'ok\n');
});

// Claude Code's own pid is never 1, and never its own with a digit more: the lock of another process, one left behind, or
// half a file is not its renewal.
for (const [name, owner] of [['another process\'s', '1'], ['a longer pid\'s', '"$$"0'], ['a half-written', "''"]] as const) {
  test(`pi killed outright: ${name} renewal lock does not keep Claude Code alive`, async () => {
    const done = join(scratch('ppc-renew-'), 'done');
    await killedHostLeavesNothing(conversation, renews(300, done, owner));
  });
}

// Claude Code makes the lock folder a few milliseconds before the file that names its holder, and removes that file before
// the folder. pi can die in between: the watcher gives the file a moment (about 0.1 s) before it judges.
const lock = 'lock="$CLAUDE_CONFIG_DIR/.oauth_refresh.lock"\nmkdir -p "$lock"';

test('pi killed outright: a renewal whose lock has no holder named yet is given a moment, and is not cut', async () => {
  const done = join(scratch('ppc-renew-'), 'done');
  await killedHostLeavesNothing(conversation, `${lock}
ready
cat >/dev/null
sleep 0.05
printf '{"pid":%s}' $$ > "$lock.owner"
sleep 1 && echo ok > '${done}'
rm -f "$lock.owner"; rmdir "$lock"
exec sleep 300`, 1_000 + AT_ONCE_MS);
  assert.equal(readFileSync(done, 'utf8'), 'ok\n');
});

test('pi killed outright: a lock being released, its holder\'s name gone already, is not left behind', async () => {
  let left = '';
  await killedHostLeavesNothing((binary, root) => {
    left = join(root, 'config', '.oauth_refresh.lock');
    return conversation(binary, root);
  }, `${lock}
printf '{"pid":%s}' $$ > "$lock.owner"
ready
cat >/dev/null
sleep 0.5
rm -f "$lock.owner"; sleep 0.07; rmdir "$lock"
exec sleep 300`);
  assert.equal(existsSync(left), false);
});

test('pi killed outright: a lock that never gets a holder\'s name keeps Claude Code alive for a moment only', () =>
  killedHostLeavesNothing(conversation, `${lock}\nready\nexec sleep 300`, 1_000));

// One left unnamed by an earlier kill is there before Claude Code starts, so it is not the lock of this one's renewal.
test('pi killed outright: a lock left unnamed before Claude Code started gets no moment, in which it could ask the API', async () => {
  const sent = join(scratch('ppc-renew-'), 'sent');
  await killedHostLeavesNothing((binary, root) => `
    (await import('node:fs')).mkdirSync(${JSON.stringify(join(root, 'config', '.oauth_refresh.lock'))}, { recursive: true });
    ${conversation(binary, root).replace(/import \{ ClaudeProcess \} from (.*);/, 'const { ClaudeProcess } = await import($1);')}
  `, `cat >/dev/null\nsleep 0.06\necho sent > '${sent}'\nexec sleep 300`);
  assert.equal(existsSync(sent), false);
});

test('a path that is a directory fails to start with its own error', async () => {
  const root = scratch('ppc-left-');
  const proc = launch(root, root);
  await assert.rejects(proc.ready, /claude refused to start/);
  assert.equal(proc.spawnError, 'EACCES');
});

async function endLeavesNothing(then: string, end: (proc: ClaudeProcess) => unknown) {
  const fake = standIn(then);
  const proc = launch(fake.binary, fake.root);
  let pids: number[] = [];
  try {
    pids = await fake.started();
    await end(proc);
    await proc.exited;
    await gone(pids);
  } finally {
    proc.kill();
    cleanUp(pids);
  }
}

test('a process stopped between turns takes what it started with it', () => endLeavesNothing('cat >/dev/null', (proc) => proc.stop()));
test('a killed process takes what it started with it', () => endLeavesNothing('exec sleep 300', (proc) => proc.kill()));
test('a process that exits by itself takes what it started with it', () => endLeavesNothing('exit 0', () => {}));

test('a warm process stays while pi lives', async () => {
  const fake = standIn('cat >/dev/null');
  const proc = launch(fake.binary, fake.root);
  let pids: number[] = [];
  try {
    pids = await fake.started();
    await new Promise((r) => setTimeout(r, 2_500));
    assert.deepEqual(pids.map(isAlive), [true, true]);
    assert.equal(proc.alive, true);
    await proc.stop();
  } finally {
    proc.kill();
    cleanUp(pids);
  }
});
