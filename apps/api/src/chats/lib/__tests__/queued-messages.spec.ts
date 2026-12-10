import { describe, expect, it } from 'vitest';
import { batchInstruction, deliveryOf, nextBatch, sameWhere } from '../queued-messages.js';

const ALEX = '3f8e1c2a-0000-4000-8000-0000000000a1';
const SAM = '3f8e1c2a-0000-4000-8000-0000000000a2';
const RUNNER = '3f8e1c2a-0000-4000-8000-0000000000f1';

describe('messages sent while an agent works', () => {
  it('shows a client how each goes to the agent while it is queued or delivered, and nothing else', () => {
    expect(deliveryOf({ delivery: 'steer', deliveryState: 'queued' })).toEqual({ mode: 'steer', state: 'queued' });
    expect(deliveryOf({ delivery: 'follow_up', deliveryState: 'delivered' })).toEqual({ mode: 'follow_up', state: 'delivered' });
    // A removed one is never listed; an ordinary message has none.
    expect(deliveryOf({ delivery: 'steer', deliveryState: 'removed' })).toBeNull();
    expect(deliveryOf({ delivery: null, deliveryState: null })).toBeNull();
  });

  it("starts the next run with the oldest sender's messages in a row, so it acts for one person", () => {
    const queued = [
      { id: '1', authorUserId: ALEX, content: 'Use the blue logo.' },
      { id: '2', authorUserId: ALEX, content: '  And the new footer.  ' },
      { id: '3', authorUserId: SAM, content: 'Check the prices too.' },
      { id: '4', authorUserId: ALEX, content: 'Thanks!' },
    ];
    const batch = nextBatch(queued);
    expect(batch.map((message) => message.id)).toEqual(['1', '2']);
    expect(batchInstruction(batch)).toBe('Use the blue logo.\n\nAnd the new footer.');
    // Sam's waits for that run's end, then starts the one after it.
    expect(nextBatch(queued.slice(2)).map((message) => message.id)).toEqual(['3']);
    expect(nextBatch([])).toEqual([]);
  });

  it('keeps the next run on the Mac or runner its person picked, and leaves the rest to the usual place', () => {
    expect(sameWhere({ sandbox: { kind: 'mac', runnerId: RUNNER } })).toBe(`mac:${RUNNER}`);
    expect(sameWhere({ sandbox: { kind: 'runner', runnerId: RUNNER } })).toBe(`runner:${RUNNER}`);
    expect(sameWhere({ sandbox: { kind: 'docker' } })).toBeNull();
    expect(sameWhere({ sandbox: null })).toBeNull();
  });
});
