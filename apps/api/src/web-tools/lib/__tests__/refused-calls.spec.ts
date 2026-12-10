import { describe, expect, it } from 'vitest';
import { REFUSED_CALLS_LIMIT, REFUSED_CALLS_WINDOW_MS, RefusedCalls } from '../refused-calls.js';

describe("each caller's refused web calls", () => {
  it('turns a caller away once it has the limit of refusals in the window, and lets it back after', () => {
    expect([REFUSED_CALLS_LIMIT, REFUSED_CALLS_WINDOW_MS]).toEqual([10, 60_000]);
    let now = 1_000_000;
    const refused = new RefusedCalls(3, 60_000, () => now);
    for (let i = 0; i < 3; i++) {
      expect(refused.over('ws-1:alex')).toBe(false);
      refused.note('ws-1:alex');
      now += 1_000;
    }
    expect(refused.over('ws-1:alex')).toBe(true);
    // Another caller, or the same person in another workspace, isn't.
    expect(refused.over('ws-1:sam')).toBe(false);
    expect(refused.over('ws-2:alex')).toBe(false);
    // Once the first refusal is older than the window, a call goes again.
    now += 57_001;
    expect(refused.over('ws-1:alex')).toBe(false);
  });
});
