import { describe, expect, it } from 'vitest';
import { attachment, exportFileName, freeName, safeName } from '../export-names.js';

describe('export names', () => {
  it('names files after the artboard, with @2x and @3x for images', () => {
    expect(exportFileName('Instagram post', 'png', 1)).toBe('Instagram post.png');
    expect(exportFileName('Instagram post', 'png', 2)).toBe('Instagram post@2x.png');
    expect(exportFileName('Story', 'jpg', 3)).toBe('Story@3x.jpg');
    expect(exportFileName('Story', 'svg', 2)).toBe('Story.svg');
  });

  it('adds " 2" (then " 3") when a name is taken, before the scale', () => {
    const taken = new Set(['instagram post@2x.png']);
    expect(freeName('Instagram post@2x.png', taken)).toBe('Instagram post 2@2x.png');
    expect(freeName('Instagram post@2x.png', taken)).toBe('Instagram post 3@2x.png');
    expect(freeName('Q4.pdf', taken)).toBe('Q4.pdf');
    expect(freeName('q4.PDF', taken)).toBe('q4 2.PDF');
  });

  it('keeps names safe for files and headers', () => {
    expect(safeName('  Plans / pricing: Q4?  ', 'x')).toBe('Plans pricing Q4');
    expect(safeName('..', 'k3f9x2ab')).toBe('k3f9x2ab');
    expect(attachment('Fernway “Q4”.pdf')).toBe(`attachment; filename="Fernway _Q4_.pdf"; filename*=UTF-8''Fernway%20%E2%80%9CQ4%E2%80%9D.pdf`);
  });
});
