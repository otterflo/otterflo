import { describe, expect, it } from 'vitest';
import { checkImage, imageSize, maybeImage, sniffImage } from '../images.js';

const jpeg = (width: number, height: number) =>
  Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 0x01, 0x01, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, ...Array(12).fill(3), 0xff, 0xd9,
  ]);

describe('images for read_file', () => {
  it('knows images by their first bytes, never by the name, and reads their size', () => {
    expect(sniffImage(jpeg(640, 480))).toBe('image/jpeg');
    expect(imageSize(jpeg(640, 480), 'image/jpeg')).toEqual({ width: 640, height: 480 });
    const gif = Buffer.from([...Buffer.from('GIF89a'), 4, 0, 5, 0, 0, 0, 0, 0x3b]);
    expect(sniffImage(gif)).toBe('image/gif');
    expect(imageSize(gif, 'image/gif')).toEqual({ width: 4, height: 5 });
    const webp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0', 'latin1'), Buffer.from([0x7f, 0x07, 0x00, 0x37, 0x04, 0x00])]);
    expect(sniffImage(webp)).toBe('image/webp');
    expect(imageSize(webp, 'image/webp')).toEqual({ width: 1920, height: 1080 });
    expect(sniffImage(Buffer.from('hello'))).toBeNull();
    expect(checkImage(Buffer.from('hello'))).toEqual({ kind: 'not-image' });
    expect(maybeImage('/General/Shot.PNG', null)).toBe(true);
    expect(maybeImage('/General/plan.md', 'image/svg+xml')).toBe(true);
    expect(maybeImage('/General/plan.md', 'text/markdown')).toBe(false);
  });

  it('refuses a damaged image plainly', () => {
    expect(checkImage(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toEqual({ kind: 'refused', note: "This image's size in pixels couldn't be read, so only its details are shown." });
  });
});
