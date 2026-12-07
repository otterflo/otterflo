import { describe, expect, it } from 'vitest';
import { isPlanPath, planFileName, planPathOf, UNTITLED_PLAN } from '../plan-file.js';

describe('a standing lead\'s plan file (contracts/agent-swarms.md, "A lead that stays")', () => {
  it("is in its person's My files, named after the chat", () => {
    expect(planPathOf('Spring launch')).toBe('/My files/plans/Spring launch.md');
    expect(planPathOf(null)).toBe(`/My files/plans/${UNTITLED_PLAN}.md`);
    expect(planPathOf('   ')).toBe('/My files/plans/Untitled chat.md');
  });

  it("keeps what a file name can't hold out of the name", () => {
    expect(planFileName('Q3 / Q4 plan')).toBe('Q3 Q4 plan.md');
    expect(planFileName('..hidden')).toBe('hidden.md');
    expect(planFileName('Line\none')).toBe('Line one.md');
    expect(planFileName('x'.repeat(300))).toBe(`${'x'.repeat(120)}.md`);
  });

  it('matches the plan file regardless of case and doubled slashes', () => {
    const plan = planPathOf('Spring launch');
    expect(isPlanPath('/my files/plans/spring launch.md', plan)).toBe(true);
    expect(isPlanPath('My files//plans/Spring launch.md', plan)).toBe(true);
    expect(isPlanPath('/My files/plans/Spring launch.md.bak', plan)).toBe(false);
    expect(isPlanPath('/General/plans/Spring launch.md', plan)).toBe(false);
  });
});
