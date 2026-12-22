// Reads a file of JSON lines that another process may still be writing: the stand-in Claude Code's log, or a trace.
import { existsSync, readFileSync } from 'node:fs';

/**
 * The file's lines, parsed; none when there is no file yet. Only complete lines (ended by a newline) count: an append creates
 * the file before it writes to it, so a test that polls can find it empty or its last line cut. A complete line that is not
 * JSON still throws.
 */
export function jsonLines(file: string): any[] {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : [];
}
