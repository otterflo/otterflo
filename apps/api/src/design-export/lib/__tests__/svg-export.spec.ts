import { brandCss, parseArtboard } from '@otterflo/design';
import { describe, expect, it } from 'vitest';
import { artboardSize, artboardSvg } from '../svg-export.js';

const LOGO = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></svg>');
const tree = parseArtboard(
  '<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" style="width: 1080px; height: 1080px; background: var(--brand-primary);">' +
    '<img data-oid="a1b2c3" src="../assets/logo.svg" alt="Acme">' +
    '<h1 data-oid="d4e5f6" style="font-family: var(--brand-font-display);">Plans &amp; pricing <br>for teams</h1>' +
    '<div data-oid="g7h8i9" style="background-image: url(../assets/acme-mark.png);"></div>' +
    '<svg data-oid="s1s1s1" viewBox="0 0 24 24" width="24" height="24"><path data-oid="p1p1p1" d="M0 0h24v24H0z" fill="#34D399"></path></svg>' +
    '</div>',
);

describe('artboardSvg', () => {
  const svg = artboardSvg(tree, new Map([['logo.svg', { bytes: LOGO, mediaType: 'image/svg+xml' }]]), brandCss({ format: 1, name: 'Acme', colors: [{ id: 'indigo-600', name: 'Indigo', value: '#4338CA', role: 'primary' }], fonts: [], radii: [], logos: [] }));

  it('holds the artboard as XHTML in a foreignObject, at its size', () => {
    expect(svg).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1080" height="1080" viewBox="0 0 1080 1080">/);
    expect(svg).toContain('<foreignObject x="0" y="0" width="1080" height="1080"><div xmlns="http://www.w3.org/1999/xhtml" data-artboard="" data-oid="k3f9x2ab" data-name="Instagram post"');
    expect(svg).toContain('Plans &amp; pricing <br data-oid=');
    expect(svg).toMatch(/<br data-oid="[a-z0-9]{6}"\/>for teams/);
    expect(svg).toContain('<svg data-oid="s1s1s1" xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('--brand-primary: #4338CA;');
    expect(svg).toContain('<title>Instagram post</title>');
  });

  it('inlines assets as data URLs, and drops what it has no file for', () => {
    expect(svg).toContain(`src="data:image/svg+xml;base64,${LOGO.toString('base64')}"`);
    expect(svg).not.toContain('../assets/');
    expect(svg).not.toContain('acme-mark.png');
  });

  it('is well-formed XML', async () => {
    // Every open tag is closed in order: a cheap check without an XML parser.
    const body = svg.replace(/^<\?xml[^>]*>\n/, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
    const stack: string[] = [];
    for (const match of body.matchAll(/<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|[^>"])*?)(\/?)>/g)) {
      const [, closing, name, , self] = match;
      if (self) continue;
      if (closing) expect(stack.pop()).toBe(name);
      else stack.push(name!);
    }
    expect(stack).toEqual([]);
  });

  it('sizes an artboard that hugs its content by its min-height, else as a square', () => {
    expect(artboardSize(parseArtboard('<div data-artboard data-oid="k3f9x2ab" style="width: 600px; height: auto; min-height: 400px;"></div>'))).toEqual({ width: 600, height: 400 });
    expect(artboardSize(parseArtboard('<div data-artboard data-oid="k3f9x2ab" style="width: 600px; height: auto;"></div>'))).toEqual({ width: 600, height: 600 });
  });
});
