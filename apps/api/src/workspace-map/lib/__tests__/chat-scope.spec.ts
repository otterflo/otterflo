import { describe, expect, it } from 'vitest';
import { chatMapScope } from '../chat-scope.js';

const GENERAL = 'root-general';
const MARKETING = 'root-marketing';
const FINANCE = 'root-finance';
const owner = { all: true, roots: new Set<string>() };
const member = (...roots: string[]) => ({ all: false, roots: new Set(roots) });

describe("a chat run's map", () => {
  it('shows its person everything they can open in a chat only they read', () => {
    expect(chatMapScope('alex', [])).toEqual({ shared: false, only: null });
    expect(chatMapScope('alex', [{ userId: 'alex', access: owner }])).toEqual({ shared: false, only: null });
  });

  it('shows only what every reader can open in a chat already shared', () => {
    const scope = chatMapScope('alex', [
      { userId: 'alex', access: owner },
      { userId: 'sam', access: member(GENERAL, MARKETING) },
      { userId: 'riley', access: member(GENERAL, MARKETING, FINANCE) },
    ]);
    expect(scope.shared).toBe(true);
    expect([...scope.only!].sort()).toEqual([GENERAL, MARKETING].sort());
    // The run's person is narrowed by their own access later; owners and admins narrow nothing.
    expect(chatMapScope('sam', [{ userId: 'alex', access: owner }, { userId: 'sam', access: member(GENERAL) }])).toEqual({ shared: true, only: null });
    expect([...chatMapScope('sam', [{ userId: 'dana', access: member(FINANCE) }, { userId: 'riley', access: member(GENERAL) }]).only!]).toEqual([]);
  });
});
