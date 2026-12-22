// A credential store in memory, for pi's real ModelRuntime in tests: nothing of the machine is read.
import type { Credential } from '@earendil-works/pi-ai';

export function memoryCredentials() {
  const stored = new Map<string, Credential>();
  return {
    read: async (id: string) => stored.get(id),
    list: async () => [...stored].map(([providerId, c]) => ({ providerId, type: c.type })),
    async modify(id: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>) {
      const next = await fn(stored.get(id));
      if (next) stored.set(id, next);
      return stored.get(id);
    },
    delete: async (id: string) => { stored.delete(id); },
  };
}
