// A design tool call's activity events (contracts/design.md, "Agent activity"), for the tools this
// module and the export module add: `started` before, then `done` (and `design.changed` when files
// changed) or `failed`. Framework-free.
import type { ActivityStatus } from '../../design/lib/design-events.js';
import type { DesignRef } from '../../design/lib/design-files.js';
import type { DesignToolContext } from '../../design/lib/design-toolset.js';

export async function withActivity<T>(
  context: DesignToolContext,
  design: DesignRef,
  call: { tool: string; artboard: string | null; oids: string[] },
  work: () => Promise<{ changed?: string[]; result: T }>,
): Promise<T> {
  const tell = (status: ActivityStatus, error?: string) =>
    context.publish(design.node.id, {
      type: 'design.activity',
      designNodeId: design.node.id,
      artboard: call.artboard,
      oids: call.oids,
      tool: call.tool,
      status,
      agent: context.agent,
      person: context.person,
      runId: context.runId,
      at: new Date().toISOString(),
      ...(error ? { error } : {}),
    });
  await tell('started');
  try {
    const done = await work();
    await tell('done');
    if (done.changed?.length) {
      await context.publish(design.node.id, { type: 'design.changed', designNodeId: design.node.id, nodeIds: [...new Set(done.changed)], at: new Date().toISOString() });
    }
    return done.result;
  } catch (error) {
    await tell('failed', error instanceof Error ? error.message : 'failed').catch(() => undefined);
    throw error;
  }
}
