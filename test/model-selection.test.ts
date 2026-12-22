// pi picks the session's model from what is configured at that moment, and the availability refresh that registering starts
// is not awaited. Here pi's real ModelRuntime and createAgentSession run with the registrations applied as pi's loader
// applies them. The first test holds every refresh back for good, so no timing is involved; the others let them finish.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Provider } from '@earendil-works/pi-ai';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type ProviderConfig } from '@earendil-works/pi-coding-agent';
import { dataPaths, PROVIDER_ID } from '../src/env.ts';
import { createExtension } from '../src/extension.ts';
import { memoryCredentials } from './fixtures/pi-provider.ts';
import { scratch } from './fixtures/scratch.ts';
import { until } from './fixtures/until.ts';

/**
 * The extension's registrations, queued while it loads and then applied as pi does: every config first, then every Provider
 * object, each in order. `errors` is what pi would report as extension errors; `objectOnly` leaves the configs out.
 */
function load(home: string, runtime: ModelRuntime, objectOnly = false) {
  process.env.PI_CODING_AGENT_DIR = home;
  const configs: [string, ProviderConfig][] = [];
  const objects: Provider[] = [];
  createExtension({ paths: dataPaths(join(home, 'data')), gentleConfigHome: null })({
    registerProvider: (p: Provider | string, config?: ProviderConfig) => typeof p === 'string' ? configs.push([p, config!]) : objects.push(p),
    registerCommand() {}, registerTool() {}, getActiveTools: () => [], setActiveTools() {}, on() {},
  } as never);
  const errors: string[] = [];
  for (const apply of [...(objectOnly ? [] : configs.map(([id, c]) => () => runtime.registerProvider(id, c))), ...objects.map((p) => () => runtime.registerNativeProvider(p))]) {
    try { apply(); } catch (error) { errors.push((error as Error).message); }
  }
  return errors;
}

const runtimeFor = (modelsPath: string | null = null, credentials = memoryCredentials()) => ModelRuntime.create({ credentials, modelsPath, allowModelNetwork: false });

/** What pi shows and resolves for the provider once the refreshes have finished. */
async function state(runtime: ModelRuntime) {
  await runtime.refresh({ allowNetwork: false });
  // A registration's own refresh may still supersede that one: wait for the check's answer to be in what pi shows.
  await until(() => runtime.getProviderAuthStatus(PROVIDER_ID).label === 'Claude Code login (/claude-login)', 'the availability check');
  const provider = runtime.getProvider(PROVIDER_ID)!;
  const model = runtime.getModel(PROVIDER_ID, 'claude-opus-5-6')!;
  return {
    status: runtime.getProviderAuthStatus(PROVIDER_ID),
    check: await runtime.checkAuth(PROVIDER_ID),
    auth: (await runtime.getAuth(model))?.auth,
    // Only whether there is one: pi adds its own to a provider it composes with models.json, a new function each time.
    login: typeof provider.auth.apiKey?.login,
    models: runtime.getModels(PROVIDER_ID),
    error: runtime.getError(),
  };
}

test('the claude-subscription models can be selected as soon as the extension is registered, before any availability refresh ends', { timeout: 30_000 }, async () => {
  const home = scratch('ppc-select-');
  let held = false;
  const credentials = memoryCredentials();
  const list = credentials.list;
  // Every availability refresh reads the credential list: held, it never commits.
  credentials.list = () => held ? new Promise<never>(() => {}) : list();
  const runtime = await runtimeFor(null, credentials);
  held = true;
  assert.deepEqual(load(home, runtime), []);
  // Read here, synchronously after registering.
  const configured = runtime.hasConfiguredAuth(PROVIDER_ID);
  // No key reaches a request, even now.
  assert.equal((await runtime.getAuth(runtime.getModel(PROVIDER_ID, 'claude-opus-5-6')!))?.auth.apiKey, undefined);

  const settingsManager = SettingsManager.inMemory();
  const resourceLoader = new DefaultResourceLoader({ cwd: home, agentDir: home, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true });
  await resourceLoader.reload();
  const { session, modelFallbackMessage } = await createAgentSession({ cwd: home, agentDir: home, modelRuntime: runtime, resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(home) });
  try {
    assert.equal(session.model?.provider, PROVIDER_ID, modelFallbackMessage);
    assert.equal(session.model?.id, 'claude-opus-5-6');
    assert.equal(configured, true);
  } finally {
    session.dispose();
  }
});

test('once the refreshes finish, pi sees exactly the Provider object: auth status, request auth, no login, the models', async () => {
  const [both, alone] = [await runtimeFor(), await runtimeFor()];
  assert.deepEqual(load(scratch('ppc-select-'), both), []);
  assert.deepEqual(load(scratch('ppc-select-'), alone, true), []);
  const result = await state(both);
  assert.deepEqual(result, await state(alone));
  assert.deepEqual(result.status, { configured: true, source: 'environment', label: 'Claude Code login (/claude-login)' });
  assert.equal(result.auth?.apiKey, undefined);
  assert.equal(result.login, 'undefined');
  assert.equal(result.models[0]!.baseUrl, '');
});

for (const [name, model] of [
  ['with its api', { id: 'my-model', api: 'claude-code-process', baseUrl: 'https://mine.invalid' }],
  // It takes the api from the Provider object's models: pi's check of a config alone would refuse it and stop pi.
  ['without an api', { id: 'my-model', baseUrl: 'https://mine.invalid' }],
] as const) {
  test(`a custom model ${name} for this provider in models.json is kept, as with the Provider object alone`, async () => {
    const home = scratch('ppc-select-');
    const modelsPath = join(home, 'models.json');
    writeFileSync(modelsPath, JSON.stringify({ providers: { [PROVIDER_ID]: { models: [model] } } }));
    const [both, alone] = [await runtimeFor(modelsPath), await runtimeFor(modelsPath)];
    assert.deepEqual(load(home, both), []);
    assert.deepEqual(load(home, alone, true), []);
    const result = await state(both);
    assert.deepEqual(result, await state(alone));
    assert.ok(result.models.some((m) => m.id === 'my-model'));
  });
}
