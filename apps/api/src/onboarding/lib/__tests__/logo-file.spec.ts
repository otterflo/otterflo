import { describe, expect, it } from 'vitest';
import { droppedLogo, LOGO_UPLOAD_BYTES, logoFileName } from '../logo-file.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64');
const drop = (bytes: Buffer | string, mediaType: string) => () => droppedLogo({ data: Buffer.from(bytes).toString('base64'), mediaType });

describe('a dropped logo', () => {
  it('is taken as it is when it is the picture its type says, one pixel or one megabyte', () => {
    expect(drop(PNG, 'image/png')()).toEqual({ bytes: PNG, mediaType: 'image/png' });
    const full = Buffer.concat([PNG, Buffer.alloc(LOGO_UPLOAD_BYTES - PNG.length)]);
    expect(drop(full, 'image/png')().bytes).toHaveLength(LOGO_UPLOAD_BYTES);
    for (const [bytes, mediaType] of [
      [Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
      ['GIF89a', 'image/gif'],
      ['RIFF\0\0\0\0WEBP', 'image/webp'],
      ['<?xml version="1.0"?>\n<!-- Acme -->\n<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'],
    ] as const) {
      expect(drop(bytes, mediaType)().mediaType).toBe(mediaType);
    }
  });

  it('is refused when it is empty, a byte too large, another kind of file, or a kind that isn’t taken', () => {
    expect(drop('', 'image/png')).toThrow('The dropped logo is empty.');
    expect(drop(Buffer.concat([PNG, Buffer.alloc(LOGO_UPLOAD_BYTES + 1 - PNG.length)]), 'image/png')).toThrow('The logo can be at most 1 MB.');
    expect(drop('<html>not an image</html>', 'image/png')).toThrow("The dropped file isn't image/png.");
    expect(drop(PNG, 'image/svg+xml')).toThrow("The dropped file isn't image/svg+xml.");
    for (const mediaType of ['', 'image/bmp', 'text/html', 'image/png; charset=utf-8']) expect(drop(PNG, mediaType)).toThrow('A dropped logo needs its mediaType');
  });

  it('is kept under the first free name', () => {
    expect(logoFileName('image/png')).toBe('logo.png');
    expect(logoFileName('image/jpeg')).toBe('logo.jpg');
    expect(logoFileName('image/svg+xml', ['logo.png'])).toBe('logo.svg');
    expect(logoFileName('image/png', ['Logo.PNG', 'colors.md', 'logo-3.png'])).toBe('logo-2.png');
    expect(logoFileName('image/png', ['logo.png', 'logo-2.png', 'logo-3.png'])).toBe('logo-4.png');
  });
});
