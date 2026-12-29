import { describe, expect, it } from 'vitest';
import { byAgent, viaOtterflo, withoutFooter } from '../footer.js';

describe('withoutFooter', () => {
  it("takes off the line Otterflo put under a person's or an agent's words", () => {
    expect(withoutFooter(viaOtterflo('Looks right.\n\n- one\n- two', 'Alex Morgan'))).toBe('Looks right.\n\n- one\n- two');
    expect(withoutFooter(byAgent('Fixed in 3f2a1c9.', 'Claude Code', 'Alex Morgan'))).toBe('Fixed in 3f2a1c9.');
    // Without words of their own, there is nothing.
    expect(withoutFooter(viaOtterflo('', 'Alex Morgan'))).toBe('');
  });

  it("leaves a rule and a last line of the writer's own", () => {
    for (const text of ['Two things.\n\n---\nThe second one can wait.', 'a\n---\nb', 'By hand, through Otterflo.', '---\nBy the way', 'no rule']) expect(withoutFooter(text)).toBe(text);
  });
});
