// Runs the mock storage service on its own, for trying the API before the real storage
// service is up. From apps/api:
//   node --import @swc-node/register/esm-register test/mock-storage/main.ts
// Environment: STORAGE_PORT (4303), SERVICE_TOKEN (local-only-service-token),
// JWKS_URL (http://localhost:4302/.well-known/jwks.json), REDIS_URL (unset: no change events).
import { Redis } from 'ioredis';
import { MockStorage } from './mock-storage.js';

const port = Number(process.env.STORAGE_PORT ?? 4303);
const redis = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL) : null;

const storage = new MockStorage({
  serviceToken: process.env.SERVICE_TOKEN ?? 'local-only-service-token',
  jwksUrl: process.env.JWKS_URL ?? 'http://localhost:4302/.well-known/jwks.json',
  onEvent: async (event) => {
    await redis?.xadd('otterflo:changes', '*', 'event', JSON.stringify(event));
  },
});
const url = await storage.start(port);
console.log(`Mock storage service on ${url}${redis ? ', publishing change events to Redis' : ''}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void storage.stop().then(() => {
      redis?.disconnect();
      process.exit(0);
    });
  });
}
