import { describe, expect, it } from 'vitest';
import { BadRequest, parseRenderRequest, sniff } from '../request.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
const artboard = { id: 'k3f9x2ab', html: '<div data-artboard data-oid="k3f9x2ab" style="width: 100px; height: 50px;"></div>', width: 100, height: 50 };

describe('parseRenderRequest', () => {
  it('reads a call', () => {
    const parsed = parseRenderRequest({
      artboards: [artboard, { ...artboard, id: 'p0q1r2cd', height: null, oid: 'a1b2c3' }],
      assets: { 'logo.png': PNG.toString('base64') },
      fonts: [{ family: 'DM Sans', weight: 400, style: 'normal', base64: Buffer.from('wOF2xxxx').toString('base64') }],
      css: ':root { --brand-primary: #4338CA; }',
      format: 'png',
      scale: 2,
      maxSide: 2048,
    });
    expect(parsed.artboards[1]).toEqual({ ...artboard, id: 'p0q1r2cd', height: null, oid: 'a1b2c3' });
    expect(parsed.assets.get('logo.png')).toEqual(PNG);
    expect(parsed.fonts[0]).toMatchObject({ family: 'DM Sans', weight: '400', style: 'normal' });
    expect(parsed).toMatchObject({ format: 'png', scale: 2, maxSide: 2048 });
  });

  it.each([
    [{ artboards: [artboard], format: 'gif' }, 'format'],
    [{ artboards: [], format: 'png' }, 'artboards must list'],
    [{ artboards: Array.from({ length: 51 }, () => artboard), format: 'png' }, 'artboards must list'],
    [{ artboards: [{ ...artboard, width: 0 }], format: 'png' }, 'width'],
    [{ artboards: [{ ...artboard, height: 9000 }], format: 'png' }, 'height'],
    [{ artboards: [artboard], format: 'png', scale: 10 }, 'scale'],
    [{ artboards: [{ ...artboard, oid: 'a1b2c3' }], format: 'pdf' }, 'whole artboards'],
    [{ artboards: [artboard], format: 'png', assets: { '../secret': 'AAAA' } }, 'not an asset name'],
    [{ artboards: [artboard], format: 'png', assets: { 'a/b.png': 'AAAA' } }, 'not an asset name'],
    [{ artboards: [artboard], format: 'png', fonts: [{ family: 'X"; } body { color: red', base64: 'AAAA' }] }, 'font family'],
    [{ artboards: [{ ...artboard, id: '../x' }], format: 'png' }, 'artboard id'],
    // Paged PDFs, for documents (contracts/documents.md).
    [{ artboards: [{ ...artboard, height: null }], format: 'png', page: { size: 'letter', margin: 72 } }, 'page is for PDFs only'],
    [{ artboards: [{ ...artboard, height: null }], format: 'pdf', page: { size: 'legal', margin: 72 } }, 'page.size'],
    [{ artboards: [{ ...artboard, height: null }], format: 'pdf', page: { size: 'a4', margin: 500 } }, 'page.margin'],
    [{ artboards: [artboard], format: 'pdf', page: { size: 'a4', margin: 72 } }, 'one artboard, with height null'],
    [{ artboards: [{ ...artboard, height: null }, { ...artboard, height: null }], format: 'pdf', page: { size: 'a4', margin: 72 } }, 'one artboard'],
  ])('refuses %j', (body, message) => {
    expect(() => parseRenderRequest(body)).toThrow(BadRequest);
    expect(() => parseRenderRequest(body)).toThrow(message);
  });
});

it('reads a paged PDF call', () => {
  const parsed = parseRenderRequest({ artboards: [{ ...artboard, height: null }], format: 'pdf', page: { size: 'a4', margin: 72.4 } });
  expect(parsed.page).toEqual({ size: 'a4', margin: 72 });
  expect(parseRenderRequest({ artboards: [artboard], format: 'pdf' }).page).toBeUndefined();
});

describe('sniff', () => {
  it('knows images and fonts by their bytes, not their names', () => {
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniff(Buffer.from('GIF89a'))).toBe('image/gif');
    expect(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniff(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('image/svg+xml');
    expect(sniff(Buffer.from('wOF2....'))).toBe('font/woff2');
    expect(sniff(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
  });
});
