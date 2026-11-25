import { sanitizeArtboard } from '@otterflo/design';
import { describe, expect, it } from 'vitest';
import { assetsUsed } from '../assets-used.js';

describe('assetsUsed', () => {
  it('finds the assets an artboard shows, names with spaces included', () => {
    const { html } = sanitizeArtboard(
      '<div data-artboard data-oid="k3f9x2ab" style="width: 100px; height: 100px; background-image: url(&quot;../assets/Fern leaf.png&quot;);">' +
        '<img data-oid="a1b2c3" src="../assets/logo.svg" alt="">' +
        '<img data-oid="d4e5f6" src="assets/Team photo 2.jpg" alt="">' +
        '<div data-oid="g7h8i9" style="background: url(../assets/grain.webp) repeat;"></div>' +
        '<img data-oid="h1h1h1" src="https://elsewhere.example/x.png" alt="">' +
        '</div>',
    );
    expect([...assetsUsed(html)].sort()).toEqual(['Fern leaf.png', 'Team photo 2.jpg', 'grain.webp', 'logo.svg']);
  });
});
