// pi killed outright, with the real pinned binary. Its input then closes, and Claude Code goes on by itself: it answers a
// waiting tool call and asks the API again. So the watcher (src/process-tree.ts) ends it at once, except while it renews the
// sign-in, which it tells from the lock Claude Code holds then and the file beside it that names the holder's pid. These cases
// pin that lock and that file on the binary: a release that changes them would have a renewal cut short.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isAlive } from '../../src/process-tree.ts';
import { until } from '../fixtures/until.ts';
import { fakeInstall, pinnedBinary, sealNetwork } from './claude.ts';
import { startMockApi, type MockApi } from './mock-api.ts';

const skip = process.platform === 'win32' && 'process groups are POSIX';
const roots: string[] = [];
const hosts: ChildProcess[] = [];
let binary: string;

before(async () => {
  if (skip) return;
  binary = await pinnedBinary();
  sealNetwork();
});
after(() => {
  for (const host of hosts) host.kill('SIGKILL');
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const src = (path: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', '..', 'src', path)).href);

/** A host of its own (as pi is) with one turn of a conversation that has a tool, and `claude`'s pid once it started. */
async function host(api: MockApi, proxy: string, expired: boolean) {
  const made = fakeInstall(binary, api.url);
  roots.push(made.root);
  const pidFile = join(made.root, 'pid');
  // As the wrapper of `fakeInstall` does, so the pid is still the program's after it.
  writeFileSync(made.binary, readFileSync(made.binary, 'utf8').replace('exec ', () => `echo $$ > '${pidFile}'\nexec `));
  if (expired) {
    const file = join(made.paths.configDir, '.credentials.json');
    const credentials = JSON.parse(readFileSync(file, 'utf8'));
    credentials.claudeAiOauth.expiresAt = Date.now() - 3_600_000;
    writeFileSync(file, JSON.stringify(credentials), { mode: 0o600 });
  }
  const code = join(made.root, 'host.mjs');
  writeFileSync(code, `
    import { openClaudeService } from ${src('provider/provider.ts')};
    import { claudeModel } from ${src('models.ts')};
    import { normalizeContext } from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai'))};
    const service = openClaudeService({ paths: ${JSON.stringify(made.paths)}, binary: async () => ${JSON.stringify(made.binary)},
      settings: () => ({ claudeCodeContext: false, extraUsage: 'allow', webTools: true, contextWindow: '400k' }) });
    const tools = [{ name: 'read_note', description: 'Read a note.', parameters: { type: 'object', properties: {} } }];
    const stream = service.streamSimple(claudeModel('claude-sonnet-5-5'), normalizeContext({ systemPrompt: 'You are pi.', messages: [{ role: 'user', content: 'go', timestamp: 1 }], tools }), { sessionId: 's1' });
    stream.result().then((m) => console.log(m.stopReason));
    setInterval(() => {}, 1000);
  `);
  const child = spawn(process.execPath, [code], { env: { ...process.env, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy }, stdio: ['ignore', 'pipe', 'inherit'] });
  hosts.push(child);
  let out = '';
  child.stdout!.on('data', (d) => { out += d; });
  const claude = () => until(() => { try { return Number(readFileSync(pidFile, 'utf8')); } catch { return false; } }, 'claude to start');
  return { made, child, claude, out: () => out };
}

test('pi killed while a tool call waits: Claude Code is ended before it asks the API for anything more', { skip, timeout: 60_000 }, async () => {
  const api = await startMockApi();
  // A model that calls the tool again every time: Claude Code, left alone, would go on for as long as it lives.
  let calls = 0;
  api.reply = () => ({ blocks: [{ type: 'tool_use', id: `toolu_${++calls}`, name: 'mcp__pi__read_note', input: {} }] });
  try {
    const run = await host(api, 'http://127.0.0.1:9', false);
    const pid = await run.claude();
    await until(() => run.out().includes('toolUse'), 'the tool call', 30_000);
    run.child.kill('SIGKILL');
    await until(() => !isAlive(pid), 'claude to be gone', 5_000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(api.requests.length, 1);
  } finally { await api.close(); }
});

test('pi killed while Claude Code renews the sign-in: the renewal is not cut, and Claude Code is ended once it is over', { skip, timeout: 60_000 }, async () => {
  const api = await startMockApi();
  // The renewal is the CONNECT to Anthropic's platform: held here, then refused, so nothing leaves the machine.
  let asked = 0, cut = false, answered = false;
  const proxy = createServer((_req, res) => res.writeHead(502).end()).on('connect', (req, socket) => {
    socket.on('error', () => {});
    socket.resume();
    const first = req.url === 'platform.claude.com:443' && ++asked === 1;
    if (!first) return void socket.end('HTTP/1.1 502 no\r\n\r\n');
    socket.on('close', () => { cut = !answered; });
    setTimeout(() => { answered = true; socket.end('HTTP/1.1 502 no\r\n\r\n'); }, 3_000);
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const run = await host(api, `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, true);
    const pid = await run.claude();
    await until(() => asked, 'the renewal', 30_000);
    const owner = JSON.parse(readFileSync(join(run.made.paths.configDir, '.oauth_refresh.lock.owner'), 'utf8'));
    assert.equal(owner.pid, pid, 'the lock names the process that renews');
    run.child.kill('SIGKILL');
    await until(() => answered || cut, 'the renewal to end');
    assert.equal(cut, false, 'the renewal was cut');
    await until(() => !isAlive(pid), 'claude to be gone', 5_000);
  } finally {
    proxy.closeAllConnections();
    proxy.close();
    await api.close();
  }
});
