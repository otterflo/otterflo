import { parseTokens } from '@otterflo/design';
import { describe, expect, it } from 'vitest';
import { colorName, colorsMd, tokenId, tokensJson } from '../company-files.js';

describe('tokens.json from onboarding (contracts/design.md, "The brand kit")', () => {
  it('names each color from its hue and lightness, the first as primary, with ids that are slugs of the names', () => {
    const text = tokensJson({ shortName: 'Fernway', colors: ['#1F7A4D', '#a7d7b8', '#0F2E22'] }, 'logo.png');
    expect(JSON.parse(text)).toEqual({
      format: 1,
      name: 'Fernway',
      colors: [
        { id: 'green-700', name: 'Green 700', value: '#1F7A4D', role: 'primary' },
        { id: 'green-300', name: 'Green 300', value: '#A7D7B8' },
        { id: 'green-900', name: 'Green 900', value: '#0F2E22' },
      ],
      fonts: [],
      radii: [],
      logos: ['logo.png'],
    });
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('reads back as the same kit through @otterflo/design', () => {
    const text = tokensJson({ shortName: 'Fernway', colors: ['#4338CA', '#34D399', '#14142B', '#FFFFFF'] }, 'logo.svg');
    const kit = parseTokens(text);
    expect(kit).toEqual(JSON.parse(text));
    expect(kit!.colors.map((color) => [color.id, color.role ?? null])).toEqual([
      ['indigo-500', 'primary'],
      ['green-500', null],
      ['indigo-900', null],
      ['white', null],
    ]);
  });

  it('keeps ids unique when two colors get the same name', () => {
    const kit = JSON.parse(tokensJson({ shortName: 'Fernway', colors: ['#2563EB', '#2462EA', '#2563EC'] }, null));
    expect(kit.colors.map((color: { id: string; name: string }) => [color.id, color.name])).toEqual([
      ['blue-500', 'Blue 500'],
      ['blue-500-2', 'Blue 500 2'],
      ['blue-500-3', 'Blue 500 3'],
    ]);
    expect(kit.logos).toEqual([]);
  });

  it('writes an empty kit when onboarding found no colors', () => {
    expect(JSON.parse(tokensJson({ shortName: 'Northwind', colors: [] }, null))).toEqual({ format: 1, name: 'Northwind', colors: [], fonts: [], radii: [], logos: [] });
  });
});

describe('color names and token ids', () => {
  it('names neutrals, and every hue family', () => {
    expect(colorName('#FFFFFF')).toBe('White');
    expect(colorName('#000000')).toBe('Black');
    expect(colorName('#6B7280')).toBe('Gray 500');
    expect(colorName('#F5F5F7')).toBe('Gray 50');
    expect(colorName('#DC2626')).toBe('Red 500');
    expect(colorName('#EA580C')).toBe('Orange 500');
    expect(colorName('#7C3AED')).toBe('Violet 400');
    expect(colorName('#DB2777')).toBe('Pink 500');
    expect(colorName('not a color')).toBe('Color');
  });

  it('makes ids of 1 to 40 characters of [a-z0-9-]', () => {
    expect(tokenId('Green 700')).toBe('green-700');
    expect(tokenId('  Brand  / Primary! ')).toBe('brand-primary');
    expect(tokenId('***')).toBe('color');
    expect(tokenId('a'.repeat(39) + ' b')).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(tokenId('a'.repeat(39) + ' b').endsWith('-')).toBe(false);
  });
});

describe('colors.md', () => {
  it('lists the colors, the accent first', () => {
    expect(colorsMd({ name: 'Fernway Software', colors: ['#1F7A4D', '#A7D7B8'] })).toBe('# Fernway Software colors\n\n- #1F7A4D (accent)\n- #A7D7B8\n');
    expect(colorsMd({ name: 'Fernway Software', colors: [] })).toBe('# Fernway Software colors\n\n_No colors yet._\n');
  });
});
