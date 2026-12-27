import { describe, expect, it } from 'vitest';
import { cardImageUrls, ImageCache, imageTypeOf } from '../card-media.js';

const bytes = (...values: number[]) => Uint8Array.from(values);

describe('what an image is, by its first bytes', () => {
  it('knows PNG, JPEG, GIF and WebP', () => {
    expect(imageTypeOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(imageTypeOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(imageTypeOf(Buffer.from('GIF89a…'))).toBe('image/gif');
    expect(imageTypeOf(Buffer.from('GIF87a…'))).toBe('image/gif');
    expect(imageTypeOf(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
  });

  it('refuses everything else, SVG and HTML named .png included', () => {
    expect(imageTypeOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBeNull();
    expect(imageTypeOf(Buffer.from('<html>'))).toBeNull();
    expect(imageTypeOf(Buffer.from('%PDF-1.7'))).toBeNull();
    // A WAV is RIFF too.
    expect(imageTypeOf(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]))).toBeNull();
    expect(imageTypeOf(bytes(0x89, 0x50))).toBeNull();
    expect(imageTypeOf(bytes())).toBeNull();
  });
});

describe("a card's images from other sites", () => {
  it("are its preview's images with a URL, each once: no videos, no workspace files", () => {
    const plugin = {
      preview: {
        kind: 'post',
        media: [
          { kind: 'image', name: 'launch.png', url: 'https://images.acme.example/launch.png', path: null },
          { kind: 'image', name: 'launch.png', url: 'https://images.acme.example/launch.png', path: null },
          { kind: 'video', name: 'demo.mp4', url: 'https://images.acme.example/demo.mp4', path: null },
          { kind: 'image', name: 'logo.png', url: null, path: '/Marketing/logo.png' },
          'not an item',
        ],
      },
    };
    expect(cardImageUrls(plugin)).toEqual(['https://images.acme.example/launch.png']);
    expect(cardImageUrls({ preview: { kind: 'email' } })).toEqual([]);
    expect(cardImageUrls(null)).toEqual([]);
  });

  it('are those of every post of a batch, and of no other field', () => {
    const image = (name: string) => `https://images.acme.example/${name}.png`;
    const plugin = {
      inputs: [
        { text: 'One', photos: [{ url: image('one') }], link: { url: image('link') } },
        { text: 'Two', photos: { url: image('two') } },
        { text: 'Three', photos: [image('three'), { url: 'https://images.acme.example/demo.mp4' }] },
        null,
      ],
      preview: { kind: 'post', media: [{ kind: 'image', name: 'one.png', url: image('one'), path: null }], paths: { text: 'text', media: 'photos' } },
    };
    expect(cardImageUrls(plugin)).toEqual([image('one'), image('two'), image('three')]);
    expect(cardImageUrls({ ...plugin, preview: { kind: 'fields', paths: { media: 'photos' } } })).toEqual([]);
  });
});

describe('the image cache', () => {
  const image = (size: number) => ({ bytes: Buffer.alloc(size), mediaType: 'image/png' as const });

  it('keeps an image a few minutes', () => {
    let now = 0;
    const cache = new ImageCache(8, 1024, () => now);
    cache.set('a', image(10), 300);
    expect(cache.get('a')?.bytes.length).toBe(10);
    now = 299_000;
    expect(cache.get('a')).not.toBeNull();
    now = 300_000;
    expect(cache.get('a')).toBeNull();
  });

  it('drops the oldest past its entries or its bytes', () => {
    const cache = new ImageCache(2, 100);
    cache.set('a', image(10));
    cache.set('b', image(10));
    cache.set('c', image(10));
    expect(cache.get('a')).toBeNull();
    expect(cache.get('c')).not.toBeNull();
    cache.set('d', image(95));
    expect(cache.get('b')).toBeNull();
    expect(cache.get('c')).toBeNull();
    expect(cache.get('d')).not.toBeNull();
  });
});
