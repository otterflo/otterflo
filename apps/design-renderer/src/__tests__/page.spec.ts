import { describe, expect, it } from 'vitest';
import { fontFaces, pageHtml, pagedCss, styleText } from '../page.js';
import type { RenderFont } from '../request.js';

const font: RenderFont = { family: 'DM Sans', weight: '400', style: 'normal', bytes: Buffer.from('wOF2') };

describe('pageHtml', () => {
  it('sanitizes the artboard again before drawing', () => {
    const html = pageHtml(
      {
        id: 'k3f9x2ab',
        width: 100,
        height: 100,
        html:
          '<div data-artboard data-oid="k3f9x2ab" style="width: 100px; height: 100px;">' +
          '<img data-oid="a1b2c3" src="https://tracker.example/pixel.png" onerror="alert(1)">' +
          '<script>alert(1)</script><iframe src="https://elsewhere.example"></iframe>' +
          '<div data-oid="d4e5f6" style="background: url(https://tracker.example/bg.png); color: red;">Hi</div></div>',
      },
      '',
      [],
    );
    expect(html).not.toContain('tracker.example');
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('iframe');
    expect(html).toContain('color: red;');
    expect(html).toContain('Hi');
  });

  it('keeps the call CSS inside its style element', () => {
    expect(styleText('a { content: "</style><img src=x>"; }')).not.toContain('<');
    const html = pageHtml({ id: 'k3f9x2ab', width: 10, height: 10, html: '<div data-artboard data-oid="k3f9x2ab"></div>' }, '</style><script>x()</script>', [font]);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).not.toContain('<script>');
  });

  it('serves fonts from the page origin', () => {
    expect(fontFaces([font, { ...font, weight: '700', style: 'italic' }])).toBe(
      '@font-face { font-family: "DM Sans"; font-weight: 400; font-style: normal; font-display: block; src: url("https://design.invalid/fonts/0"); }\n' +
        '@font-face { font-family: "DM Sans"; font-weight: 700; font-style: italic; font-display: block; src: url("https://design.invalid/fonts/1"); }',
    );
  });
});

describe('paged PDFs', () => {
  it("sets the page box after the call's CSS, so the call can't change it", () => {
    expect(pagedCss({ size: 'letter', margin: 72 })).toBe('@page { size: 816px 1056px; margin: 72px; }\nhtml, body { background: #ffffff; }');
    const html = pageHtml({ id: 'document', width: 672, height: null, html: '<div data-artboard data-oid="document"><p>Hi</p></div>' }, '@page { size: 10px 10px; }', [], { size: 'a4', margin: 48 });
    expect(html.indexOf('@page { size: 794px 1123px; margin: 48px; }')).toBeGreaterThan(html.indexOf('@page { size: 10px 10px; }'));
  });
});
