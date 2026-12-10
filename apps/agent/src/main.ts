#!/usr/bin/env node
// Otterflo's built-in agent: ACP on stdin and stdout (contracts/builtin-agent.md). stdout carries
// protocol messages only, so everything else that would print there goes to stderr.
import { serveAcp } from './acp.js';
import { DEFAULT_RUN_FILE } from './run-file.js';

// Pi never reaches the network on its own: no model catalog refresh, no tool downloads, no version check.
process.env.PI_OFFLINE ??= '1';
process.env.PI_SKIP_VERSION_CHECK ??= '1';
const toStderr = (...args: unknown[]) => console.error(...args);
console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;
console.warn = toStderr;

const log = (line: string) => process.stderr.write(`[otterflo-agent] ${line}\n`);

process.on('unhandledRejection', (error) => log(`Unhandled: ${error instanceof Error ? error.message : String(error)}`));
// Stopped from outside: exit, so background commands end with the agent ('exit' stops them).
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(signal, () => process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 } as const)[signal]));

serveAcp({
  input: process.stdin,
  output: process.stdout,
  runFilePath: process.env.OTTERFLO_RUN_FILE || DEFAULT_RUN_FILE,
  version: process.env.OTTERFLO_AGENT_VERSION || 'dev',
  log,
}).then(
  () => process.exit(0),
  (error: unknown) => {
    log(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
