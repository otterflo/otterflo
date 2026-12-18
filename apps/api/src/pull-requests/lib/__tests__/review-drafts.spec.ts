import { describe, expect, it } from 'vitest';
import { anchorFields, reviewComment, validAnchor } from '../review-drafts.js';

describe('draft line comments (contracts/pull-request-review.md, "Reviews")', () => {
  it("becomes a review's comment in GitHub's shape, a range only when it spans lines", () => {
    expect(reviewComment({ anchor: { path: 'src/app.ts', side: 'RIGHT', line: 42 }, body: ' Use json() ' }, null)).toEqual({ path: 'src/app.ts', line: 42, side: 'RIGHT', body: 'Use json()' });
    expect(reviewComment({ anchor: { path: 'src/app.ts', side: 'RIGHT', line: 42, startLine: 40 }, body: 'These' }, null)).toEqual({
      path: 'src/app.ts',
      line: 42,
      side: 'RIGHT',
      start_line: 40,
      start_side: 'RIGHT',
      body: 'These',
    });
    expect(reviewComment({ anchor: { path: 'a', side: 'RIGHT', line: 3, startLine: 3, startSide: 'RIGHT' }, body: 'x' }, null)).not.toHaveProperty('start_line');
    // Through the App, each gets the footer.
    expect(reviewComment({ anchor: { path: 'a', side: 'LEFT', line: 1 }, body: 'Gone?' }, 'Alex Morgan').body).toBe('Gone?\n\n---\nAlex Morgan via Otterflo');
    expect(anchorFields({ path: 'a', side: 'LEFT', line: 1 })).toEqual({ path: 'a', line: 1, side: 'LEFT' });
  });

  it('takes only anchors GitHub could', () => {
    expect(validAnchor({ path: 'src/app.ts', side: 'RIGHT', line: 1 })).toBe(true);
    expect(validAnchor({ path: 'src/app.ts', side: 'LEFT', line: 9, startLine: 3, startSide: 'LEFT' })).toBe(true);
    for (const bad of [null, {}, { path: '', side: 'RIGHT', line: 1 }, { path: 'a', side: 'UP', line: 1 }, { path: 'a', side: 'RIGHT', line: 0 }, { path: 'a', side: 'RIGHT', line: 1.5 }, { path: 'a', side: 'RIGHT', line: 2, startLine: 5 }, { path: 'a\0b', side: 'RIGHT', line: 1 }]) {
      expect(validAnchor(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});
