import { describe, expect, it } from 'vitest';
import { isDesignPath, readDesignPath } from '../design-path.js';

describe("a task's design path", () => {
  it('reads the path of a .design folder, forgiving slips with slashes', () => {
    expect(readDesignPath('/Marketing/Spring launch/social-posts.design')).toBe('/Marketing/Spring launch/social-posts.design');
    expect(readDesignPath('  Marketing//Spring launch/Deck.DESIGN/ ')).toBe('/Marketing/Spring launch/Deck.DESIGN');
  });

  it('refuses what is not one', () => {
    for (const value of [null, 3, ['/a/b.design'], '', '/social-posts.design', '/Marketing/notes.md', '/Marketing/.design', '/Marketing/../x.design', '/Marketing/./x.design', '/Marketing/x\u0007.design', `/M/${'x'.repeat(4100)}.design`]) {
      expect(readDesignPath(value), String(value).slice(0, 40)).toBeNull();
    }
  });

  it('takes only the canonical form in API requests', () => {
    expect(isDesignPath('/Marketing/Spring launch/social-posts.design')).toBe(true);
    expect(isDesignPath('Marketing/social-posts.design')).toBe(false);
    expect(isDesignPath('/Marketing/social-posts.design/')).toBe(false);
  });
});
