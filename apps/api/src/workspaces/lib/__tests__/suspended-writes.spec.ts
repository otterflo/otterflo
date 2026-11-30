import { describe, expect, it } from 'vitest';
import { refusesWhileSuspended, writeContext, writeContextFor } from '../suspended-writes.js';

describe('suspended writes', () => {
  it('refuses changes only, and not on a route allowed while suspended', () => {
    for (const method of ['POST', 'put', 'PATCH', 'DELETE']) expect(refusesWhileSuspended(writeContextFor(method, false)), method).toBe(true);
    for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(refusesWhileSuspended(writeContextFor(method, false)), method).toBe(false);
    expect(refusesWhileSuspended(writeContextFor('POST', true))).toBe(false);
    // Outside a request (the runner's, a sweep), nothing is refused here.
    expect(refusesWhileSuspended(undefined)).toBe(false);
  });

  it('keeps the context through everything the handler awaits', async () => {
    const store = writeContextFor('POST', false);
    const seen = await writeContext.run(store, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return writeContext.getStore();
    });
    expect(seen).toBe(store);
    expect(writeContext.getStore()).toBeUndefined();
  });
});
