import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { isNeutral, normalizeHex, pngColors, pngSize, svgColors } from '../colors.js';
import { pickColors } from '../read-company.js';

function png(width: number, height: number, colorType: 2 | 6, pixel: (x: number, y: number) => number[], declared?: { width: number; height: number }): Buffer {
  const channels = colorType === 6 ? 4 : 3;
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * channels + 1) + 1 + x * channels);
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(declared?.width ?? width, 0);
  header.writeUInt32BE(declared?.height ?? height, 4);
  header.set([8, colorType, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('brand colours', () => {
  it('normalizes hex and rgb values', () => {
    expect(normalizeHex('#1f7a4d')).toBe('#1F7A4D');
    expect(normalizeHex('abc')).toBe('#AABBCC');
    expect(normalizeHex('#1F7A4DFF')).toBe('#1F7A4D');
    expect(normalizeHex('rgb(31, 122, 77)')).toBe('#1F7A4D');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex('rgb(300, 0, 0)')).toBeNull();
  });

  it('tells neutrals from accents', () => {
    expect(isNeutral('#FFFFFF')).toBe(true);
    expect(isNeutral('#0A0A0A')).toBe(true);
    expect(isNeutral('#777777')).toBe(true);
    expect(isNeutral('#1F7A4D')).toBe(false);
  });

  it('reads the common colours of a PNG, ignoring transparent and white pixels', () => {
    const logo = png(20, 20, 6, (x, y) => (y < 5 ? [255, 255, 255, 255] : x < 2 ? [0, 0, 0, 0] : y >= 15 ? [167, 215, 184, 255] : [31, 122, 77, 255]));
    expect(pngSize(logo)).toEqual({ width: 20, height: 20 });
    expect(pngColors(logo)).toEqual(['#1F7A4D', '#A7D7B8']);
    const rgb = png(8, 8, 2, () => [74, 18, 224]);
    expect(pngColors(rgb)).toEqual(['#4A12E0']);
  });

  it('gives no colours for a PNG that lies about its size, or that is too large to decode', () => {
    expect(pngColors(png(4, 4, 2, () => [1, 2, 3], { width: 4000, height: 4000 }))).toEqual([]);
    expect(pngColors(png(4, 4, 2, () => [1, 2, 3], { width: 4, height: 400 }))).toEqual([]);
    expect(pngColors(Buffer.from('not a png'))).toEqual([]);
  });

  it('reads an SVG’s fills, most used first', () => {
    expect(svgColors('<svg><path fill="#1F7A4D"/><path fill="#1f7a4d"/><path style="fill:#A7D7B8"/><rect fill="#fff"/></svg>')).toEqual(['#1F7A4D', '#A7D7B8']);
  });

  it('puts the accent first and leaves white out', () => {
    const source = { kind: 'domain' as const, signal: 'test' };
    expect(pickColors([{ hex: '#FFFFFF', source }, { hex: '#222222', source }, { hex: '#1F7A4D', source }, { hex: '#1E7B4C', source }])).toEqual([
      { hex: '#1F7A4D', role: 'accent', source },
      { hex: '#222222', role: 'other', source },
    ]);
  });
});
