import { describe, expect, it } from 'vitest';
import { classifyBusiness } from '../business-types.js';
import { aboutLink, domainLabel, findName, logoCandidates, oneLine, parseManifest, shortNameOf } from '../findings.js';
import { scanHtml } from '../html.js';
import { emailDomain, isPublicEmailDomain } from '../public-email-domains.js';
import { suggestedTeams } from '../team-suggestions.js';
import { detectTools } from '../tool-patterns.js';
import { normalizeWebsite, WebsiteError } from '../website.js';

describe('company findings', () => {
  it('names the company from its pages, and shortens the name for the workspace', () => {
    expect(shortNameOf('Fernway Software', 'fernway')).toBe('Fernway');
    expect(shortNameOf('Northgate Dental Group', 'northgatedental')).toBe('Northgate Dental');
    expect(shortNameOf('Larkspur Analytics, Inc.', 'larkspur')).toBe('Larkspur');
    expect(shortNameOf('Quillfeather', 'quill')).toBe('Quillfeather');
    expect(domainLabel('northgate-dental.co.uk')).toBe('northgate-dental');
    expect(domainLabel('fernway.example')).toBe('fernway');
    const titled = scanHtml('<title>Clinic booking | Fernway Software</title>', 'https://fernway.example/');
    expect(findName([titled], 'fernway.example', null, null)).toEqual({ value: 'Fernway Software', short: 'Fernway', source: { kind: 'page', url: 'https://fernway.example/', signal: 'title' } });
    expect(findName([scanHtml('<p>nothing</p>', 'https://bare.example/')], 'bare-bones.example', null, null)).toMatchObject({ value: 'Bare Bones', source: { kind: 'domain' } });
  });

  it('keeps one line of description', () => {
    expect(oneLine('Online booking for clinics. And much more besides.')).toBe('Online booking for clinics.');
    expect(oneLine('x '.repeat(300)).length).toBeLessThanOrEqual(201);
  });

  it('ranks logo candidates, square icons first', () => {
    const home = scanHtml(
      `<head><meta property="og:image" content="/og.png"><link rel="icon" href="/favicon.ico"><link rel="icon" type="image/svg+xml" href="/icon.svg">
       <link rel="apple-touch-icon" href="/touch.png"></head><body><header><img src="/img/brand-logo.svg"><img src="/hero.jpg"></header></body>`,
      'https://fernway.example/',
    );
    const manifest = parseManifest(Buffer.from(JSON.stringify({ icons: [{ src: '/small.png', sizes: '48x48' }, { src: '/big.png', sizes: '512x512' }] })), 'https://fernway.example/m.json');
    expect(logoCandidates(home, manifest).map((candidate) => [candidate.kind, candidate.url.replace('https://fernway.example', '')])).toEqual([
      ['apple-touch-icon', '/touch.png'],
      ['manifest', '/big.png'],
      ['header-image', '/img/brand-logo.svg'],
      ['og:image', '/og.png'],
      ['favicon', '/icon.svg'],
    ]);
  });

  it('finds the About page on the same site only', () => {
    expect(aboutLink(scanHtml('<a href="https://other.example/about">About</a><a href="/about-us">Us</a>', 'https://fernway.example/'))).toBe('https://fernway.example/about-us');
    expect(aboutLink(scanHtml('<a href="https://www.fernway.example/story#top">About</a>', 'https://fernway.example/'))).toBe('https://www.fernway.example/story');
    expect(aboutLink(scanHtml('<a href="https://other.example/about">About</a>', 'https://fernway.example/'))).toBeNull();
  });

  it('spots tools by their scripts and links, with where they were seen', () => {
    const page = scanHtml(
      '<script src="https://js.stripe.com/v3"></script><script>window.intercomSettings = {}</script><a href="https://fernway.notion.site/docs">Docs</a><script src="https://evil-js.stripe.com.example/x.js"></script>',
      'https://fernway.example/',
    );
    expect(detectTools([page]).map((tool) => [tool.id, tool.source.kind === 'page' ? tool.source.signal : null])).toEqual([
      ['intercom', 'inline script intercomSettings'],
      ['stripe', 'script js.stripe.com'],
      ['notion', 'link notion.site'],
    ]);
  });

  it('classifies the business from schema.org, tools and words', () => {
    const words = scanHtml('<title>Bright Smiles</title><p>Our dental clinic welcomes new patients for appointments every day of the week.</p>', 'https://smiles.example/');
    expect(classifyBusiness([words], []).value).toBe('healthcare');
    const shop = scanHtml('<title>Store</title>', 'https://shop.example/');
    expect(classifyBusiness([shop], [{ id: 'shopify', name: 'Shopify', category: 'commerce', source: { kind: 'domain', signal: 'x' } }]).value).toBe('ecommerce');
    expect(classifyBusiness([scanHtml('<title>Hello</title>', 'https://x.example/')], []).value).toBe('other');
  });

  it('suggests teams per business type', () => {
    expect(suggestedTeams('software').map((team) => team.name)).toEqual(['Development', 'Product', 'Marketing', 'Sales', 'Support', 'Customer success']);
    expect(suggestedTeams('nonprofit').every((team) => team.on)).toBe(true);
  });
});

describe('email domains and websites', () => {
  it('knows personal email domains', () => {
    for (const domain of ['gmail.com', 'outlook.com', 'icloud.com', 'proton.me', 'yahoo.com', 'yahoo.co.uk', 'hotmail.fr', 'GMAIL.COM']) expect(isPublicEmailDomain(domain), domain).toBe(true);
    for (const domain of ['fernway.example', 'gmail.fernway.example', 'mail.fernway.com']) expect(isPublicEmailDomain(domain), domain).toBe(false);
    expect(emailDomain('Priya@Fernway.Example')).toBe('fernway.example');
    expect(emailDomain('no-at-sign')).toBeNull();
    expect(emailDomain('a@localhost')).toBeNull();
  });

  it('reads what people type as a homepage, refusing what can’t be a public site', () => {
    expect(normalizeWebsite('fernway.com')).toEqual({ url: 'https://fernway.com/', host: 'fernway.com', domain: 'fernway.com' });
    expect(normalizeWebsite('http://WWW.Fernway.com/pricing?x=1')).toEqual({ url: 'https://www.fernway.com/', host: 'www.fernway.com', domain: 'fernway.com' });
    for (const input of ['', 'localhost', '127.0.0.1', 'http://[::1]/', 'fernway.com:8443', 'ftp://fernway.com', 'intranet.local', 'db.internal', 'user:pw@fernway.com', '0x7f000001', 'fern_way.com', 'single']) {
      expect(() => normalizeWebsite(input), input).toThrow(WebsiteError);
    }
  });
});
