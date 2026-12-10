import { describe, expect, it } from 'vitest';
import { freeName, generatedImageName, imageKind, pngSize } from '../image-files.js';

/** A 1×1 PNG. */
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('the images generate_image reads and writes', () => {
  it('knows PNG, JPEG and WebP by their first bytes, and nothing else', () => {
    expect(imageKind(TINY_PNG)).toBe('png');
    expect(imageKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('jpeg');
    expect(imageKind(Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]))).toBe('webp');
    expect(imageKind(Buffer.from('GIF89a'))).toBeNull();
    expect(imageKind(Buffer.from('<svg/>'))).toBeNull();
    expect(imageKind(Buffer.alloc(0))).toBeNull();
  });

  it("reads a PNG's width and height from its header", () => {
    expect(pngSize(TINY_PNG)).toEqual({ width: 1, height: 1 });
    expect(pngSize(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it('names an image it saves as a pasted image is named, in UTC, and never takes a name in use', () => {
    const at = new Date('2026-12-09T18:42:07.500Z');
    expect(generatedImageName(at)).toBe('Generated image 2026-12-09 at 18.42.07.png');
    expect(generatedImageName(at, 'jpeg')).toBe('Generated image 2026-12-09 at 18.42.07.jpg');
    expect(freeName('hero.png', [])).toBe('hero.png');
    expect(freeName('hero.png', ['HERO.png'])).toBe('hero 2.png');
    expect(freeName('hero.png', ['hero.png', 'hero 2.png'])).toBe('hero 3.png');
  });
});
