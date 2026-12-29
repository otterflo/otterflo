import { parseTokens } from '@otterflo/design';
import { describe, expect, it } from 'vitest';
import { colorName, colorsMd, mergeTokens, plainCompanyMd, replaceDraft, tokenId, tokensJson } from '../company-files.js';
import type { ConfirmedCompany } from '../onboarding-types.js';

describe('tokens.json from onboarding (contracts/design.md, "The brand kit")', () => {
  it('names each color from its hue and lightness, the first as primary, with ids that are slugs of the names', () => {
    const text = tokensJson({ shortName: 'Acme', colors: ['#1F7A4D', '#a7d7b8', '#0F2E22'] }, 'logo.png');
    expect(JSON.parse(text)).toEqual({
      format: 1,
      name: 'Acme',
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
    const text = tokensJson({ shortName: 'Acme', colors: ['#4338CA', '#34D399', '#14142B', '#FFFFFF'] }, 'logo.svg');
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
    const kit = JSON.parse(tokensJson({ shortName: 'Acme', colors: ['#2563EB', '#2462EA', '#2563EC'] }, null));
    expect(kit.colors.map((color: { id: string; name: string }) => [color.id, color.name])).toEqual([
      ['blue-500', 'Blue 500'],
      ['blue-500-2', 'Blue 500 2'],
      ['blue-500-3', 'Blue 500 3'],
    ]);
    expect(kit.logos).toEqual([]);
  });

  it('writes an empty kit when onboarding found no colors', () => {
    expect(JSON.parse(tokensJson({ shortName: 'Acme', colors: [] }, null))).toEqual({ format: 1, name: 'Acme', colors: [], fonts: [], radii: [], logos: [] });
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
    expect(colorsMd({ name: 'Acme Software', colors: ['#1F7A4D', '#A7D7B8'] })).toBe('# Acme Software colors\n\n- #1F7A4D (accent)\n- #A7D7B8\n');
    expect(colorsMd({ name: 'Acme Software', colors: [] })).toBe('# Acme Software colors\n\n_No colors yet._\n');
  });
});

describe('the files after a change of the company', () => {
  const company = (changes: Partial<ConfirmedCompany> = {}): ConfirmedCompany => ({
    name: 'Acme Software',
    shortName: 'Acme',
    domain: 'acme.example',
    website: 'https://acme.example/',
    description: 'Online booking for clinics.',
    businessType: 'software',
    colors: ['#1F7A4D', '#A7D7B8'],
    tools: [],
    enrichment: null,
    blank: false,
    lookupId: null,
    files: [],
    logoPath: null,
    ...changes,
  });

  describe('Markdown', () => {
    const was = plainCompanyMd(company());
    const will = plainCompanyMd(company({ name: 'Acme Studio', description: null, businessType: 'agency' }));

    it('writes setup’s own text again, and keeps what people wrote around it', () => {
      expect(replaceDraft(was, was, will)).toBe(will);
      expect(will).toContain('# Acme Studio');
      expect(replaceDraft(`Read me first.\n\n${was}\n## Notes\n\nWe also sell gift cards.\n`, was, will)).toBe(`Read me first.\n\n${will}\n## Notes\n\nWe also sell gift cards.\n`);
    });

    it('leaves the file alone once a word in setup’s own text is someone else’s', () => {
      for (const edited of [
        was.replace('_To fill in: who buys from us._', 'Clinics with two or more rooms.'),
        was.replace('# Acme Software', '# Acme Software, Inc.'),
        was.replace(/\n$/, ' (we moved)\n'),
        `> ${was}`,
        '# Acme\n\nWritten by the agent.\n',
        '',
      ]) {
        expect(replaceDraft(edited, was, will), edited.slice(0, 40)).toBeNull();
      }
      const colors = colorsMd(company());
      expect(replaceDraft(colors.replace('- #A7D7B8', '- #A7D7B8 for buttons'), colors, colorsMd(company({ colors: ['#112233'] })))).toBeNull();
    });
  });

  describe('tokens.json', () => {
    const was = tokensJson(company(), 'logo.png');
    const will = tokensJson(company({ shortName: 'Acme Studio', colors: ['#112233', '#A7D7B8'] }), 'logo-2.svg');
    const edited = (change: (kit: any) => void) => {
      const kit = JSON.parse(was);
      change(kit);
      return JSON.stringify(kit);
    };
    const merged = (text: string) => JSON.parse(mergeTokens(text, was, will)!);

    it('is setup’s own again while nobody has worked on it, however it is laid out', () => {
      expect(mergeTokens(was, was, will)).toBe(will);
      expect(merged(edited(() => undefined))).toEqual(JSON.parse(will));
    });

    it('keeps the fonts, logos and colors people added, and their names for colors that stay', () => {
      const text = edited((kit) => {
        kit.name = 'Acme brand';
        kit.fonts.push({ id: 'body', name: 'Body', family: 'Inter' });
        kit.logos.push('mark.svg');
        kit.colors[1].name = 'Mint';
        kit.colors.push({ id: 'sky-900', name: 'Ink', value: '#0A0A23', role: 'text' });
        kit.note = 'Ask Dana first.';
      });
      const kit = merged(text);
      expect(kit).toEqual({
        format: 1,
        name: 'Acme brand',
        colors: [
          // Setup's name for the new main color, moved off the id someone took.
          { id: 'sky-900-2', name: 'Sky 900', value: '#112233', role: 'primary' },
          { id: 'green-300', name: 'Mint', value: '#A7D7B8' },
          { id: 'sky-900', name: 'Ink', value: '#0A0A23', role: 'text' },
        ],
        fonts: [{ id: 'body', name: 'Body', family: 'Inter' }],
        radii: [],
        logos: ['logo-2.svg', 'mark.svg'],
        note: 'Ask Dana first.',
      });
      const { note: _, ...known } = kit;
      expect(parseTokens(JSON.stringify(kit))).toEqual(known);
    });

    it('makes a color someone named the main one, once', () => {
      const text = edited((kit) => {
        kit.colors[0].name = 'Leaf';
        kit.colors[1].name = 'Mint';
      });
      const next = tokensJson(company({ colors: ['#A7D7B8', '#1F7A4D'] }), 'logo.png');
      expect(JSON.parse(mergeTokens(text, was, next)!).colors).toEqual([
        { id: 'green-300', name: 'Mint', value: '#A7D7B8', role: 'primary' },
        { id: 'green-700', name: 'Leaf', value: '#1F7A4D' },
      ]);
    });

    it('drops the logo with the company’s, and adds the first one', () => {
      const none = tokensJson(company(), null);
      const text = edited((kit) => kit.logos.push('mark.svg'));
      expect(JSON.parse(mergeTokens(text, was, none)!).logos).toEqual(['mark.svg']);
      expect(JSON.parse(mergeTokens(none.replace('"logos": []', '"logos": ["mark.svg"]'), none, was)!).logos).toEqual(['logo.png', 'mark.svg']);
    });

    it('changes only what the change is about', () => {
      const text = edited((kit) => {
        kit.colors[0].value = '#1F7A4E';
        kit.logos = ['mark.svg'];
      });
      const renamed = JSON.parse(mergeTokens(text, was, tokensJson(company({ shortName: 'Acme Studio' }), 'logo.png'))!);
      expect(renamed).toEqual({ ...JSON.parse(text), name: 'Acme Studio' });
      // The name is theirs, and so is how the file is laid out: nothing to write.
      const named = text.replace('"name":"Acme"', '"name":"Acme brand"');
      expect(mergeTokens(named, was, tokensJson(company({ shortName: 'Acme Studio' }), 'logo.png'))).toBe(named);
    });

    it('leaves a file that isn’t a kit any more', () => {
      for (const text of ['', '{', '[]', 'null', '"kit"', '7']) expect(mergeTokens(text, was, will), text).toBeNull();
      // A kit with nothing readable in it still gets the colors.
      expect(merged('{"colors":"none","logos":7}')).toMatchObject({ colors: [{ value: '#112233' }, { value: '#A7D7B8' }], logos: ['logo-2.svg'] });
    });
  });
});
