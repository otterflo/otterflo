import { parseArtboard, parseTokens } from '@otterflo/design';
import { describe, expect, it } from 'vitest';
import { designChecks } from '../design-checks.js';

const KIT = parseTokens(
  JSON.stringify({
    format: 1,
    name: 'Fernway',
    colors: [{ id: 'indigo-600', name: 'Indigo 600', value: '#4338CA', role: 'primary' }],
    fonts: [{ id: 'display', name: 'Display', family: 'Fraunces' }],
  }),
);

const artboard = (id: string, attrs: string, style: string, children = '') => ({
  id,
  tree: parseArtboard(`<div data-artboard data-oid="${id}" ${attrs} style="${style}">${children}</div>`, { id }),
});

describe('a design request\'s checks', () => {
  const post = artboard('k3f9x2ab', 'data-name="Instagram post" data-preset="instagram-post"', 'width: 1080px; height: 1080px; background: var(--brand-primary);',
    '<h1 data-oid="d4e5f6" style="color: #3B82F6; font-family: Fraunces;">Plans</h1>');
  const story = artboard('p0q1r2cd', 'data-name="Story" data-preset="story"', 'width: 1080px; height: 1600px;');
  const hugging = artboard('a0b1c2d3', 'data-name="LinkedIn post" data-preset="linkedin-post"', 'width: 1200px; height: auto;');
  const free = artboard('e4f5g6h7', 'data-name="Sketch"', 'width: 500px; height: 500px;');
  const unknown = artboard('i8j9k0l1', 'data-name="Old" data-preset="no-such-preset"', 'width: 1px; height: 1px;');

  it('lists brand warnings by artboard, and counts the artboards that kept their preset size', () => {
    const checks = designChecks([post, story, hugging, free, unknown], KIT);
    expect(checks.brand.warnings).toBe(1);
    expect(checks.brand.byArtboard.map((item) => [item.artboard, item.name, item.warnings.map((w) => [w.kind, w.oid, w.value])])).toEqual([
      ['k3f9x2ab', 'Instagram post', [['off-brand-color', 'd4e5f6', '#3B82F6']]],
      ['p0q1r2cd', 'Story', []],
      ['a0b1c2d3', 'LinkedIn post', []],
      ['e4f5g6h7', 'Sketch', []],
      ['i8j9k0l1', 'Old', []],
    ]);
    // A height that hugs its content matches; artboards without a known preset aren't counted.
    expect(checks.sizes).toEqual({
      ok: 2,
      total: 3,
      mismatches: [{ artboard: 'p0q1r2cd', name: 'Story', preset: 'story', expected: { width: 1080, height: 1920 }, actual: { width: 1080, height: 1600 } }],
    });
  });

  it('has no brand checks without a kit', () => {
    const checks = designChecks([post], null);
    expect(checks.brand).toEqual({ warnings: 0, byArtboard: [{ artboard: 'k3f9x2ab', name: 'Instagram post', warnings: [] }] });
    expect(designChecks([], KIT)).toEqual({ brand: { warnings: 0, byArtboard: [] }, sizes: { ok: 0, total: 0, mismatches: [] } });
  });
});
