import { describe, expect, it } from 'vitest';
import type { RunFileChanges } from '../../../runs/lib/run-types.js';
import type { ChangeEvent } from '../changes.js';
import { runLines } from '../run-lines.js';

const RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_RUN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const node = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const event = (n: number, runId: string | null) => ({ nodeId: node(n), by: { runId } }) as unknown as ChangeEvent;

describe('runLines', () => {
  const counted = {
    files: [
      { nodeId: node(1), path: '/General/plan.md', added: 12, removed: 3, version: 4 },
      { nodeId: node(2), path: '/General/map.png', added: null, removed: null, version: 1 },
      { nodeId: node(3), path: '/Finance/Salaries.csv', added: 900, removed: 0, version: 2 },
    ],
    missing: ['/Finance/Bonus.csv'],
  } as unknown as RunFileChanges;

  it('gives the lines of each file the answer has a change of, without its path', () => {
    expect(runLines(RUN, counted, [event(1, RUN), event(1, RUN), event(2, RUN)])).toEqual([
      { nodeId: node(1), added: 12, removed: 3 },
      { nodeId: node(2), added: null, removed: null },
    ]);
  });

  it("goes by the run's own changes: someone else's of the same file say nothing of it", () => {
    expect(runLines(RUN, counted, [event(3, OTHER_RUN), event(1, null)])).toEqual([]);
  });

  it('is empty until the run is counted', () => {
    expect(runLines(RUN, null, [event(1, RUN)])).toEqual([]);
  });
});
