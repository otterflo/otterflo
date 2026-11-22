// The agent worker. Reads apps/agents/.env (values already in the environment win), then runs
// until SIGINT or SIGTERM. docs/development.md has the variables.
import { fileURLToPath } from 'node:url';
import { loadDotenv, parseEnv } from './env.js';

loadDotenv(fileURLToPath(new URL('../.env', import.meta.url)));
// Mastra's usage telemetry stays off unless someone turns it on.
process.env.MASTRA_TELEMETRY_DISABLED ??= '1';

const env = parseEnv(process.env);
// Imported after the environment is ready: Mastra reads some settings when it loads.
const { Worker } = await import('./worker.js');
const worker = new Worker({ env });
await worker.start();

let stopping = false;
const shutdown = (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`Received ${signal}; stopping the agent worker`);
  worker
    .stop()
    .catch((error: unknown) => console.error(error))
    .finally(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
