import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { hideAccountEmail } from '../src/privacy.ts';
import { assertMode, POSIX_ONLY } from './fixtures/platform.ts';
import { scratch } from './fixtures/scratch.ts';

function config(value: unknown): { dir: string; file: string } {
  const dir = join(scratch('ppc-privacy-'), 'claude-code');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, '.claude.json');
  writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  return { dir, file };
}

test('the account email is removed from Claude Code\'s config, and everything else is kept', () => {
  const { dir, file } = config({ oauthAccount: { accountUuid: 'a', emailAddress: 'owner@example.invalid', fullName: 'Owner' }, userID: 'u' });
  hideAccountEmail(dir);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { oauthAccount: { accountUuid: 'a', fullName: 'Owner' }, userID: 'u' });
  assertMode(file, 0o600);
});

test('a config without the email is left untouched, and a missing or empty one is no error', () => {
  const { dir, file } = config({ oauthAccount: { accountUuid: 'a' } });
  const before = statSync(file).mtimeMs;
  const text = readFileSync(file, 'utf8');
  hideAccountEmail(dir);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.equal(statSync(file).mtimeMs, before);
  const empty = join(scratch('ppc-privacy-'), 'none');
  hideAccountEmail(empty);
  assert.equal(existsSync(empty), false);
  writeFileSync(file, '');
  hideAccountEmail(dir);
});

const EMAIL = 'owner@example.invalid';
const profile = JSON.stringify({ oauthAccount: { accountUuid: 'a', emailAddress: EMAIL } });

test('a byte order mark and the older .config.json do not hide the email from it', () => {
  const { dir, file } = config({});
  writeFileSync(file, `\ufeff${profile}`);
  writeFileSync(join(dir, '.config.json'), profile);
  hideAccountEmail(dir);
  for (const name of ['.claude.json', '.config.json']) assert.doesNotMatch(readFileSync(join(dir, name), 'utf8'), /owner@/, name);
});

test('a linked config becomes a private copy without the email, and its target is not changed', { skip: POSIX_ONLY }, () => {
  const { file: target } = config(JSON.parse(profile));
  const before = readFileSync(target, 'utf8');
  for (const to of [target, join(scratch('ppc-privacy-'), 'nowhere.json')]) {
    const dir = scratch('ppc-privacy-');
    const file = join(dir, '.claude.json');
    symlinkSync(to, file);
    hideAccountEmail(dir);
    assert.ok(!existsSync(file) || lstatSync(file).isFile(), 'still a link');
    if (existsSync(file)) { assert.doesNotMatch(readFileSync(file, 'utf8'), /owner@/); assertMode(file, 0o600); }
  }
  assert.equal(readFileSync(target, 'utf8'), before);
});

test('when the email cannot be shown to be out it says why and what to do', { skip: POSIX_ONLY }, () => {
  const refused = (dir: string, why: RegExp) => assert.throws(() => hideAccountEmail(dir), (e: Error) => why.test(e.message) && /Remedy: /.test(e.message) && !e.message.includes(EMAIL));
  const locked = config(JSON.parse(profile));
  chmodSync(locked.dir, 0o500);
  try { refused(locked.dir, /cannot be written/); } finally { chmodSync(locked.dir, 0o700); }
  assert.deepEqual(readdirSync(locked.dir), ['.claude.json']);
  const damaged = config({});
  writeFileSync(damaged.file, `${profile} x`);
  refused(damaged.dir, /is not valid JSON/);
  assert.equal(readFileSync(damaged.file, 'utf8'), `${profile} x`);
  chmodSync(damaged.file, 0);
  try { refused(damaged.dir, /cannot be read/); } finally { chmodSync(damaged.file, 0o600); }
  // The whole folder linked elsewhere: nothing there is the extension's to change.
  const elsewhere = config(JSON.parse(profile));
  const linked = join(scratch('ppc-privacy-'), 'claude-code');
  symlinkSync(elsewhere.dir, linked);
  refused(linked, /is a link/);
  assert.match(readFileSync(elsewhere.file, 'utf8'), /owner@/);
});

test('temporary copies left by a pi that was killed are removed, and no other file', { skip: POSIX_ONLY }, () => {
  const { dir } = config({ oauthAccount: { accountUuid: 'a' } });
  const dead = 999_999_999;
  const kept = [`.claude.json.${process.ppid}.tmp`, `.claude.json.tmp.${dead}.1`, `other.${dead}.tmp`];
  for (const name of [...kept, `.claude.json.${dead}.tmp`, `.config.json.${dead}.tmp`]) writeFileSync(join(dir, name), profile);
  hideAccountEmail(dir);
  assert.deepEqual(readdirSync(dir).sort(), ['.claude.json', ...kept].sort());
});

test('other shapes of config are not written', () => {
  for (const value of [{ oauthAccount: null }, [], 'x', null]) {
    const { dir, file } = config(value);
    const before = statSync(file).mtimeMs;
    hideAccountEmail(dir);
    assert.equal(statSync(file).mtimeMs, before, JSON.stringify(value));
  }
});
