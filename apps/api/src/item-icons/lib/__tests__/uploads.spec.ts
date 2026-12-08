import { describe, expect, it } from 'vitest';
import { imageTypeOf } from '../uploads.js';

describe('imageTypeOf', () => {
  it('tells PNG, JPEG and GIF by their first bytes, and nothing else', () => {
    expect(imageTypeOf(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(imageTypeOf(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageTypeOf(Buffer.from('GIF89a...'))).toBe('image/gif');
    expect(imageTypeOf(Buffer.from('GIF87a...'))).toBe('image/gif');
    expect(imageTypeOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(imageTypeOf(Buffer.from('RIFF....WEBP'))).toBeNull();
    expect(imageTypeOf(new Uint8Array())).toBeNull();
  });
});
