import { describe, expect, it } from 'vitest';
import { isDesignPath, readDesignPath } from '../design-path.js';

describe("a task's design path", () => {
  it("reads a design folder's path, forgiving slips with slashes", () => {
    expect(readDesignPath('/Marketing/Spring launch/Social posts')).toBe('/Marketing/Spring launch/Social posts');
    expect(readDesignPath('  Marketing//Spring launch/Social posts/ ')).toBe('/Marketing/Spring launch/Social posts');
  });

  it("reads an older design's path, ending in .design, the same", () => {
    expect(readDesignPath('/Marketing/Spring launch/social-posts.design')).toBe('/Marketing/Spring launch/social-posts.design');
    expect(readDesignPath('Marketing/Deck.DESIGN/')).toBe('/Marketing/Deck.DESIGN');
  });

  it('refuses what is not one', () => {
    for (const value of [null, 3, ['/a/b'], '', '/Marketing', '   /  ', '/Marketing/../x', '/Marketing/./x', '/Marketing/x\u0007', `/M/${'x'.repeat(4100)}`]) {
      expect(readDesignPath(value), String(value).slice(0, 40)).toBeNull();
    }
  });

  it('takes only the canonical form in API requests', () => {
    expect(isDesignPath('/Marketing/Spring launch/Social posts')).toBe(true);
    expect(isDesignPath('Marketing/Social posts')).toBe(false);
    expect(isDesignPath('/Marketing/Social posts/')).toBe(false);
  });
});
