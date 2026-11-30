// The design renderer (contracts/design.md, "Screenshots and export"). Environment:
// - RENDERER_KEY: 64 hex characters, the key derived from the service token (the API's
//   STORAGE_SERVICE_TOKEN) with BLAKE3 derive_key: `printf %s "$SERVICE_TOKEN" | node
//   dist/derive-key.js`. The service token itself never enters this container, so a page that
//   broke out of Chromium would find only a key that signs render calls.
// - RENDERER_PORT: default 4304. Inside the compose network only; never published or routed.
import { ChromiumDrawer } from './render.js';
import { createRenderServer } from './server.js';

const hex = process.env.RENDERER_KEY ?? '';
if (!/^[0-9a-f]{64}$/i.test(hex)) {
  console.error('RENDERER_KEY must be the 64 hex characters derived from the service token: printf %s "$SERVICE_TOKEN" | node dist/derive-key.js');
  process.exit(1);
}
const key = Buffer.from(hex, 'hex');
// Out of the environment: nothing started later inherits it (Chromium gets an environment of its own too).
delete process.env.RENDERER_KEY;

const port = Number(process.env.RENDERER_PORT ?? 4304);
const drawer = new ChromiumDrawer();
const server = createRenderServer({ key, drawer });
server.requestTimeout = 60_000;
server.headersTimeout = 10_000;

drawer.warm().then(
  () => console.log('chromium ready'),
  (error: unknown) => console.error(`chromium did not start: ${error instanceof Error ? error.message : String(error)}`),
);
server.listen(port, '0.0.0.0', () => console.log(`design renderer listening on ${port}`));

const stop = () => {
  server.close();
  void drawer.close().finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
