import { describe, expect, it } from 'vitest';
import { checkCap, mergeCaps, resolveCaps } from '../role-caps.js';

describe('role caps for one run', () => {
  it('defaults to the workspace default for members, $50 for admins and the most a run may have for owners', () => {
    expect(resolveCaps(null, 500)).toEqual({ member: 500, admin: 5_000, owner: 100_000 });
    // The members' cap follows the workspace's default budget until an owner sets it.
    expect(resolveCaps({}, 2_000)).toEqual({ member: 2_000, admin: 5_000, owner: 100_000 });
    expect(resolveCaps({ member: 300, admin: null, owner: 500_000 }, 2_000)).toEqual({ member: 300, admin: 5_000, owner: 100_000 });
  });

  it('refuses a request above the cap, with the role and the amounts', () => {
    const caps = resolveCaps(null, 500);
    const over = checkCap('member', caps, 50_000, 500);
    expect(over).toEqual({
      overCap: {
        role: 'member',
        capCents: 500,
        requestedCents: 50_000,
        message: "Members can start runs of up to $5.00, so this run can't have $500.00. Ask an owner to raise the cap, or start this one with less.",
      },
    });
    expect(checkCap('admin', caps, 5_000, 500)).toEqual({ maxCostCents: 5_000 });
    expect(checkCap('owner', caps, 100_000, 500)).toEqual({ maxCostCents: 100_000 });
    expect('overCap' in checkCap('admin', caps, 5_001, 500)).toBe(true);
  });

  it('gives a run that asks for no budget the default, cut to the cap', () => {
    const caps = resolveCaps({ member: 200 }, 500);
    expect(checkCap('member', caps, undefined, 500)).toEqual({ maxCostCents: 200 });
    expect(checkCap('admin', caps, null, 500)).toEqual({ maxCostCents: 500 });
  });

  it('merges a change: a role left out stays, null goes back to its default', () => {
    expect(mergeCaps({ member: 200, admin: 3_000 }, { member: null })).toEqual({ admin: 3_000 });
    expect(mergeCaps({ member: 200 }, { owner: 50_000, admin: undefined })).toEqual({ member: 200, owner: 50_000 });
    expect(mergeCaps({ member: 200 }, null)).toBeNull();
    expect(mergeCaps({ member: 200 }, { member: null })).toBeNull();
  });
});
