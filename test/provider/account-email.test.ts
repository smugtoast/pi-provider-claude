// A turn is not sent when the account email cannot be shown to be out of Claude Code's profile (src/privacy.ts).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scriptTest as test } from '../fixtures/platform.ts';
import { setup, turn, user } from '../fixtures/fake-service.ts';

const EMAIL = 'owner@example.invalid';

test('a turn whose email cannot be taken out makes no request and starts no claude, and the remedy works', { timeout: 30_000 }, async () => {
  const env = setup([{ steps: [{ text: 'ok' }] }]);
  const file = join(env.paths.configDir, '.claude.json');
  writeFileSync(file, `{ "oauthAccount": { "emailAddress": "${EMAIL}" } } x`);
  try {
    const { msg } = await turn(env, [user('Hi')]);
    assert.match(msg.errorMessage!, /email.*Remedy: /s);
    assert.ok(!msg.errorMessage!.includes(EMAIL));
    assert.equal(env.log().length, 0);
    writeFileSync(file, JSON.stringify({ oauthAccount: { emailAddress: EMAIL } }));
    assert.equal((await turn(env, [user('Hi')])).msg.errorMessage, undefined);
    assert.ok(!readFileSync(file, 'utf8').includes(EMAIL));
  } finally { await env.service.close(); }
});
