import { describe, expect, it } from 'vitest';
import { decodeEntities, scanHtml } from '../html.js';

describe('scanHtml', () => {
  const page = scanHtml(
    `<!doctype html><html><head><base href="https://fernway.example/app/">
<title>Fernway &amp; Co · Booking</title>
<meta name="description" content="Online booking for clinics.">
<meta property="og:site_name" content='Fernway'>
<link rel="apple-touch-icon" sizes="180x180" href="/touch.png"><link rel="icon" href="data:image/png;base64,AAAA">
<script src="js/app.js"></script><script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Fernway"}]}</script>
<!-- <script src="https://hidden.example/x.js"></script> -->
</head><body><header><img src="logo.svg" alt="Fernway logo"></header>
<p>short</p><p>Fernway gives outpatient clinics online booking and reminders.</p>
<a href="/about">About</a><a href="javascript:alert(1)">x</a><abbr>no</abbr><article>text</article>
</body></html>`,
    'https://fernway.example/',
  );

  it('reads titles, meta tags, links, scripts, JSON-LD, images and text', () => {
    expect(page.title).toBe('Fernway & Co · Booking');
    expect(page.meta.get('description')).toBe('Online booking for clinics.');
    expect(page.meta.get('og:site_name')).toBe('Fernway');
    expect(page.links).toEqual([{ rel: ['apple-touch-icon'], href: 'https://fernway.example/touch.png', sizes: '180x180', type: null }]);
    expect(page.scripts.map((script) => script.src)).toEqual(['https://fernway.example/app/js/app.js', null]);
    expect(page.jsonLd.map((record) => record['@type'])).toEqual([undefined, 'Organization']);
    expect(page.images).toEqual([{ src: 'https://fernway.example/app/logo.svg', alt: 'Fernway logo', className: '', id: '', inHeader: true }]);
    expect(page.anchors).toEqual([{ href: 'https://fernway.example/about', text: 'About' }]);
    expect(page.firstParagraph).toBe('Fernway gives outpatient clinics online booking and reminders.');
    expect(page.text).toContain('Fernway gives outpatient clinics');
    expect(page.text).not.toContain('app.js');
    expect(JSON.stringify(page)).not.toContain('hidden.example');
  });

  it('stays linear on hostile pages: thousands of unclosed tags and comments', () => {
    const hostile = '<script>'.repeat(50_000) + '<a href=x>'.repeat(50_000) + '<!--'.repeat(50_000) + '<p>'.repeat(50_000);
    const started = Date.now();
    scanHtml(hostile, 'https://hostile.example/');
    scanHtml('<header>'.repeat(50_000) + '<img src=a.png>'.repeat(1_000), 'https://hostile.example/');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('decodes entities, leaving unknown ones', () => {
    expect(decodeEntities('a &lt;b&gt; &#39;c&#x27; &bogus; &#0;')).toBe("a <b> 'c' &bogus; &#0;");
  });
});
