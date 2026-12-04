import { describe, expect, it } from 'vitest';
import { artboardProblem, designFolderOf, fixKindOf, manifestProblem } from '../file-problems.js';

describe('fixKindOf', () => {
  it('knows task files, project.md, design.json and artboards by their paths', () => {
    expect(fixKindOf('/Marketing/tasks/MKT-12 Draft launch emails.md')).toBe('task');
    expect(fixKindOf('/Marketing/Spring launch/tasks/MKT-3.md')).toBe('task');
    expect(fixKindOf('/Marketing/Spring launch/project.md')).toBe('project');
    expect(fixKindOf('/Marketing/Social posts/design.json')).toBe('design');
    expect(fixKindOf('/Marketing/social-posts.design/DESIGN.JSON')).toBe('design');
    expect(fixKindOf('/Marketing/Social posts/artboards/k3f9x2ab.html')).toBe('artboard');
  });

  it('leaves every other file out', () => {
    expect(fixKindOf('/Marketing/notes.md')).toBeNull();
    expect(fixKindOf('/Marketing/design.json')).toBeNull();
    expect(fixKindOf('/Marketing/artboards/k3f9x2ab.html')).toBeNull();
    expect(fixKindOf('/Marketing/Social posts/index.html')).toBeNull();
    expect(fixKindOf('/Marketing/Social posts/assets/logo.svg')).toBeNull();
  });

  it("finds the design folder of design.json and of an artboard", () => {
    expect(designFolderOf('/Marketing/Social posts/design.json', 'design')).toBe('/Marketing/Social posts');
    expect(designFolderOf('/Marketing/Social posts/artboards/k3f9x2ab.html', 'artboard')).toBe('/Marketing/Social posts');
  });
});

describe('manifestProblem', () => {
  it('reads a JSON object, and an empty file, as clean', () => {
    expect(manifestProblem('{"format": 1, "order": ["k3f9x2ab"]}')).toBeNull();
    expect(manifestProblem('')).toBeNull();
  });

  it("says why design.json won't read", () => {
    expect(manifestProblem('{"format": 1, "order": [}')).toMatch(/^design\.json isn't valid JSON \(.+\), so Otterflo reads the design as if it had none\.$/);
    expect(manifestProblem('["k3f9x2ab"]')).toBe('design.json must hold one JSON object, such as {"format": 1, "order": []}.');
    expect(manifestProblem('{}', 300 * 1024)).toBe("design.json is larger than 256 KB, so Otterflo doesn't read it.");
  });
});

describe('artboardProblem', () => {
  const clean = { name: 'Instagram post', removed: [], warnings: [], size: null };

  it('is null when nothing is wrong', () => {
    expect(artboardProblem(clean)).toBeNull();
  });

  it('says what the cleanup took out, the off-brand colors and fonts, and a preset size it lost', () => {
    const problem = artboardProblem({
      name: 'Instagram post',
      removed: [
        { what: 'element', name: 'script' },
        { what: 'attribute', name: 'onclick', oid: 'a1b2c3' },
        { what: 'attribute', name: 'onclick', oid: 'd4e5f6' },
      ],
      warnings: [
        { kind: 'off-brand-color', oid: 'a1b2c3', value: '#3B82F6', suggestion: 'var(--brand-primary)' },
        { kind: 'off-brand-font', oid: 'd4e5f6', value: 'Comic Sans MS', suggestion: 'var(--brand-font-display)' },
      ],
      size: { artboard: 'k3f9x2ab', name: 'Instagram post', preset: 'instagram-post', expected: { width: 1080, height: 1080 }, actual: { width: 1000, height: 1000 } },
    });
    expect(problem).toBe(
      'The artboard "Instagram post" doesn\'t pass its checks. The cleanup took out the <script> element and the onclick attribute, which a design can\'t hold. ' +
        "It uses a color (#3B82F6) and a font (Comic Sans MS) the brand kit doesn't have. It is 1000×1000, but its preset instagram-post is 1080×1080.",
    );
  });

  it('keeps a long list of removals short', () => {
    const removed = ['script', 'style', 'iframe', 'form', 'input', 'video', 'audio'].map((name) => ({ what: 'element' as const, name }));
    expect(artboardProblem({ ...clean, name: null, removed })).toBe(
      "This artboard doesn't pass its checks. The cleanup took out the <script> element, the <style> element, the <iframe> element, the <form> element, the <input> element and 2 more, which a design can't hold.",
    );
  });
});
