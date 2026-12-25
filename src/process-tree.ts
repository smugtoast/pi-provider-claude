// Ending a Claude Code process together with what it started. POSIX signals a process group for that (a process started
// `detached` leads its own); Windows has no groups to signal, and `child.kill()` ends only the process itself, so there
// `taskkill /T` ends the tree.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { windowsProgram } from './env.ts';

/** Whether a process with this pid exists: a signal of 0 only checks. A process another user owns answers EPERM and counts as alive. */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface KillOptions {
  /** The signal on POSIX (default `SIGKILL`); Windows has only the one end. */
  signal?: NodeJS.Signals;
  /** The process leads its own group (it was started `detached`): on POSIX the whole group gets the signal. */
  group?: boolean;
  /** The Node platform (default: this system's). */
  platform?: string;
  /** For tests: starts `taskkill` (default: `child_process.spawn`). */
  spawn?: typeof nodeSpawn;
  /** Where Windows is (its `SystemRoot`) for the path of `taskkill` (default: this process's environment). */
  env?: NodeJS.ProcessEnv;
}

/** The longest a renewal of the sign-in is waited for once this process is gone, in seconds. */
const RENEWAL_WAIT_SECONDS = 10;
/** The same in looks at the lock, 0.05 s apart or more on a slow machine: the end if the clock is set back meanwhile. */
const RENEWAL_WAIT_TICKS = 20 * RENEWAL_WAIT_SECONDS;
/** The longest a lock with no holder's name yet is waited for before it is judged, in fiftieths of a second (0.1 s). */
const UNNAMED_WAIT_TICKS = 5;

/**
 * The watcher and the start of the program, for `/bin/sh -c` with the program as `$0`. The watcher is a background subshell
 * that waits for the end of fd 3, a pipe only this process holds the other end of, so it sees this process end however it ends
 * (`kill -9` too). The program's input closes then as well, and Claude Code goes on by itself (it answers a waiting tool call
 * and asks the API again), so it is ended at once, except while it renews the sign-in: a renewal cut short can lose it, and
 * after SIGTERM Claude Code waits 2 s only. It renews holding `.oauth_refresh.lock` in its config folder, beside a file that
 * names the holder's pid (2.1.358, checked by the conformance tests); only its own lock counts, so another process's, one
 * left behind or a half-written file end it at once too. It is waited for until that lock goes, `RENEWAL_WAIT_SECONDS` at most.
 * The lock is made a few milliseconds before the file, and the file is removed before the lock: a lock without it is given
 * `UNNAMED_WAIT_TICKS` for the file to appear or the lock to go, or the program could be ended holding it. In that moment
 * Claude Code can ask the API, so a lock already unnamed before the program started (`left`), which is not its own, gets none.
 * It only signals `0`, its own process group: no pid of another is kept, and the group cannot be another's while the watcher
 * is in it. `$$` is the program's pid (`exec` makes it take the shell's place, with the same exit code and signal), which is
 * only probed (signal 0).
 */
const WATCHED = `lock="$CLAUDE_CONFIG_DIR/.oauth_refresh.lock"
left=; [ -d "$lock" ] && [ ! -e "$lock.owner" ] && left=1
(trap '' TERM HUP; read -r _ <&3
renewing() { o=; w=0; while [ -z "$left" ] && [ $w -lt ${UNNAMED_WAIT_TICKS} ] && [ -d "$lock" ] && [ ! -e "$lock.owner" ]; do sleep 0.02; w=$((w+1)); done
[ -d "$lock" ] && kill -0 $$ && read -r o < "$lock.owner"; case $o in *'"pid":'$$[,}]*) ;; *) return 1;; esac; }
n=0; from=$(date +%s); while renewing; do
if [ $n -ge ${RENEWAL_WAIT_TICKS} ] || [ $(($(date +%s)-from)) -gt ${RENEWAL_WAIT_SECONDS} ]; then kill -s TERM 0; sleep 2; break; fi
sleep 0.05; n=$((n+1)); done; kill -s KILL 0) </dev/null >/dev/null 2>&1 &
exec 3<&-; exec "$0" "$@"`;

/**
 * Starts `file` so that nothing it starts stays behind: in a process group of its own, which is ended when `file` exits and,
 * by the watcher, when this process does. `group` says whether that is so (`killTree` then takes the whole group). It is not
 * on Windows, and not for a path that is not an executable file, which is started as it is so the start fails with its own error.
 * A process that leaves the group (`setsid`) is out of reach.
 */
export function spawnWatched(start: typeof nodeSpawn, file: string, args: string[], options: SpawnOptions, platform: string = process.platform): { child: ChildProcess; group: boolean } {
  let group = platform !== 'win32' && process.platform !== 'win32';
  if (group) try {
    accessSync(file, constants.X_OK);
    group = statSync(file).isFile(); // a directory has the bit too
  } catch { group = false; }
  if (!group) return { child: start(file, args, options), group };
  const child = start('/bin/sh', ['-c', WATCHED, file, ...args], { ...options, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  child.stdio?.[3]?.on('error', () => { /* the watcher is gone with its group */ });
  // What the program left, and the watcher. Its pid is still the group's while either lives; with none left there is no group.
  child.once('exit', () => {
    killTree(child, { group: true, platform });
    child.stdio?.[3]?.destroy();
  });
  return { child, group };
}

/** Ends `child`, and what it started where the system lets it be told: never throws, whether or not the process is already gone. */
export function killTree(child: ChildProcess, options: KillOptions = {}): void {
  const platform = options.platform ?? process.platform;
  const signal = options.signal ?? 'SIGKILL';
  if (platform === 'win32') {
    const fallback = once(() => { try { child.kill(); } catch { /* already gone */ } });
    if (child.pid === undefined) return fallback(); // it never started
    // One that already ended has no tree to end, and its pid may by now be another process's: taskkill would end that one.
    if (child.exitCode != null || child.signalCode != null) return;
    try {
      // The program of Windows itself, by its full path: a bare name is looked for in the working folder first.
      const taskkill = (options.spawn ?? nodeSpawn)(windowsProgram('taskkill.exe', options.env), ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      // A taskkill that fails (the process is gone, or it is not found) still leaves the process itself to end.
      taskkill.on('error', fallback);
      taskkill.on('exit', (code) => { if (code !== 0) fallback(); });
    } catch {
      fallback();
    }
    return;
  }
  try {
    if (options.group && child.pid !== undefined) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    // Already gone, or never started.
  }
}

function once(fn: () => void): () => void {
  let done = false;
  return () => { if (!done) { done = true; fn(); } };
}
