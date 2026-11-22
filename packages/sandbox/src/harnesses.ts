// The harnesses this package provides, by the harness ids in packages/agent-registry.
import { AcpHarness, type AcpHarnessOptions } from './acp/harness.js';
import { ACP_AGENTS, OPENCODE_ACP } from './agents/acp-agents.js';
import { OpencodeHarness, type OpencodeHarnessOptions } from './opencode/harness.js';
import type { Harness } from './types.js';

/** Harness ids this package can run, in the order they were built. */
export const HARNESS_IDS = ['opencode', 'claude-code', 'codex'] as const;

export type HarnessOptions = Omit<AcpHarnessOptions, 'agent' | 'image'> &
  Pick<OpencodeHarnessOptions, 'startTimeoutMs'> & {
    /** Images by harness id, over the defaults. */
    images?: Record<string, string>;
    /** How to drive OpenCode: its HTTP API (the default, richer) or ACP. */
    opencode?: 'http' | 'acp';
  };

/** The harness for an id, or undefined when this package has none for it. */
export function createHarness(id: string, options: HarnessOptions): Harness | undefined {
  const { images, opencode, startTimeoutMs, ...common } = options;
  const image = images?.[id];
  if (id === 'opencode' && opencode !== 'acp') {
    return new OpencodeHarness({ ...common, ...(image ? { image } : {}), ...(startTimeoutMs ? { startTimeoutMs } : {}) });
  }
  const agent = id === 'opencode' ? OPENCODE_ACP : ACP_AGENTS[id];
  return agent ? new AcpHarness({ ...common, agent, ...(image ? { image } : {}) }) : undefined;
}
