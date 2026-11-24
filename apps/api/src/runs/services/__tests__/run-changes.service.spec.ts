import { describe, expect, it } from 'vitest';
import type { Author, StorageVersion } from '../../../storage/lib/storage.types.js';
import { savedByRun } from '../run-changes.service.js';

const priya = '9a8b7c6d-1111-4222-8333-944455556666';
const runId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const otherRun = '1c2d3e4f-5b6e-4f70-8a9b-0c1d2e3f4a5b';

const run = {
  id: runId,
  startedBy: priya,
  agent: { id: 'opencode', name: 'OpenCode', harness: 'opencode' },
  createdAt: new Date('2026-11-24T09:00:00Z'),
  startedAt: new Date('2026-11-24T09:00:05Z'),
  finishedAt: new Date('2026-11-24T09:10:00Z'),
} as Parameters<typeof savedByRun>[0];

const version = (createdBy: Author, createdAt = '2026-11-24T09:05:00.000Z'): StorageVersion => ({
  nodeId: '4f0e2a77-1111-4222-8333-944455556666',
  version: 2,
  size: 10,
  contentHash: 'ab',
  createdAt,
  createdBy,
});
const opencode = { id: 'opencode', name: 'OpenCode' };

describe('savedByRun', () => {
  it("counts a version that names this run, and never one that names another, whoever's and whenever it is", () => {
    expect(savedByRun(run, version({ userId: priya, name: 'Priya Shah', agent: opencode, runId }))).toBe(true);
    // Saved after the run ended, past the minute: the run id says it is the run's (the runner saving its files).
    expect(savedByRun(run, version({ userId: priya, name: 'Priya Shah', agent: opencode, runId }, '2026-11-24T09:30:00.000Z'))).toBe(true);
    // Another run of the same person and agent, while this one went.
    expect(savedByRun(run, version({ userId: priya, name: 'Priya Shah', agent: opencode, runId: otherRun }))).toBe(false);
  });

  it('falls back to the person, the agent and the time for a version without a run id', () => {
    for (const runId of [undefined, null]) {
      const by = { userId: priya, name: 'Priya Shah', agent: opencode, ...(runId === undefined ? {} : { runId }) };
      expect(savedByRun(run, version(by))).toBe(true);
      expect(savedByRun(run, version(by, '2026-11-24T09:10:59.000Z'))).toBe(true);
      expect(savedByRun(run, version(by, '2026-11-24T09:11:01.000Z'))).toBe(false);
      expect(savedByRun(run, version({ ...by, agent: { id: 'codex', name: 'Codex' } }))).toBe(false);
      expect(savedByRun(run, version({ ...by, agent: null }))).toBe(false);
    }
  });
});
