// Claude Code puts the signed-in account's email in front of the first message of every conversation (a system
// reminder, for commit authorship). It reads the email from its config folder's `.claude.json`
// (`oauthAccount.emailAddress`), written when the owner signs in, or from `.config.json`, an older name it still reads
// first; without it, no email is sent. pi has its own git identity and does not need it.
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAlive } from './process-tree.ts';

const PROFILES = ['.claude.json', '.config.json'];
/** The temporary file a profile is written to, named with the pid of the pi that writes it. */
const LEFTOVER = /^\.(?:claude|config)\.json\.(\d+)\.tmp$/;

/** Removes the copies of the profile that a pi killed while writing left behind: only this module's own names, of no live pi. */
export function removeProfileLeftovers(configDir: string) {
  let names: string[];
  try { names = readdirSync(configDir); } catch { return; }
  for (const name of names) {
    const pid = Number(LEFTOVER.exec(name)?.[1] ?? NaN);
    if (Number.isNaN(pid) || (pid !== process.pid && isAlive(pid))) continue;
    try { rmSync(join(configDir, name), { force: true }); } catch { /* tried again at the next start */ }
  }
}

/**
 * Removes the account email from Claude Code's config in `configDir`, keeping everything else. A file is written only
 * when it holds the email (after a sign-in) or is a link, and replaced whole so Claude Code never reads half of it. A link
 * is never written through: it becomes a private copy without the email, and what it pointed to is not touched. When the
 * email cannot be shown to be out, it throws, with why and what to do: then Claude Code must not be started.
 */
export function hideAccountEmail(configDir: string) {
  removeProfileLeftovers(configDir);
  for (const name of PROFILES) hide(configDir, name);
}

const refusal = (name: string, why: string, remedy: string) => new Error(
  `Claude Code was not started: your account email could not be shown to be out of claude-code/${name} in the extension's data folder ` +
  `(${why}). Remedy: ${remedy}.`);
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;
const AGAIN = 'remove that file, then run /claude-logout and /claude-login';

function hide(configDir: string, name: string) {
  const file = join(configDir, name);
  let linked: boolean;
  let text: string | undefined;
  try {
    const stat = lstatSync(file);
    linked = stat.isSymbolicLink();
    if (!linked && !stat.isFile()) throw refusal(name, 'it is not a file', AGAIN);
  } catch (error) {
    if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') return;
    throw code(error) ? refusal(name, `it cannot be read (${code(error)})`, 'make it readable to you, or ' + AGAIN) : error;
  }
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    // A link to nothing: Claude Code would write the profile, email and all, where it points.
    if (!linked || code(error) !== 'ENOENT') throw refusal(name, `it cannot be read (${code(error)})`, 'make it readable to you, or ' + AGAIN);
  }
  let config: any;
  // Claude Code reads past a byte order mark.
  const json = text?.replace(/^\uFEFF/, '').trim();
  if (json) {
    try { config = JSON.parse(json); } catch { throw refusal(name, 'it is not valid JSON', AGAIN); }
  }
  const account = config?.oauthAccount;
  const holds = !!account && typeof account === 'object' && Object.hasOwn(account, 'emailAddress');
  if (!holds && !linked) return;
  // A claude-code folder that is itself a link is someone else's: nothing in it is changed.
  if (lstatSync(configDir).isSymbolicLink()) {
    if (holds) throw refusal(name, 'the claude-code folder is a link and what it points to is not changed', 'replace the link with a folder, then run /claude-login');
    return;
  }
  if (holds) delete account.emailAddress;
  const next = `${file}.${process.pid}.tmp`;
  try {
    if (text === undefined) rmSync(file, { force: true });
    else {
      writeFileSync(next, config === undefined ? '' : JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
      renameSync(next, file);
    }
  } catch (error) {
    rmSync(next, { force: true });
    if (holds) throw refusal(name, `it cannot be written (${code(error)})`, 'make the folder writable to you (and free some disk space if it is full)');
  }
}
