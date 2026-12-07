import { describe, expect, it } from 'vitest';
import { decodeEntities, formatOf, readableText } from '../readable.js';

describe('readable text', () => {
  it('knows how each row is written', () => {
    expect(formatOf('file', 'Launch plan.md')).toBe('markdown');
    expect(formatOf('file', 'notes.MDX')).toBe('markdown');
    expect(formatOf('file', 'header.html')).toBe('html');
    expect(formatOf('file', 'design.json')).toBe('json');
    expect(formatOf('file', 'main.rs')).toBe('plain');
    expect(formatOf('task', 'Write the launch announcement')).toBe('markdown');
    expect(formatOf('comment', null)).toBe('markdown');
    expect(formatOf('message', null)).toBe('markdown');
    expect(formatOf('chat', 'Q4 review')).toBe('plain');
  });

  it('takes Markdown’s marks out and keeps its words', () => {
    const text = [
      '---',
      'title: Fernway launch plan',
      'owner: alex',
      '---',
      '# Fernway launch plan',
      '',
      'Owner: **Alex Morgan** · Approver: _Jordan Carter_ (see [the brief](https://acme.example/brief "Brief") and ![logo](logo.png)).',
      '',
      '> Launch day, when we tell the world, is `Dec 25`.',
      '',
      '- [x] Press kit ~~drafted~~ sent',
      '* Emails',
      '1. Ads',
      '',
      '| When | What | Who |',
      '| --- | :---: | --- |',
      '| Dec 25 | Launch day | Everyone |',
      '',
      '***',
      '```ts',
      'const launch = "2026-12-25";',
      '```',
      '[brief]: https://acme.example/brief',
      'A <b>bold</b> claim &amp; a <https://acme.example> link.',
    ].join('\n');
    expect(readableText(text, 'markdown')).toBe(
      [
        'Fernway launch plan',
        '',
        'Owner: Alex Morgan · Approver: Jordan Carter (see the brief and logo).',
        '',
        'Launch day, when we tell the world, is Dec 25.',
        '',
        'Press kit drafted sent',
        'Emails',
        'Ads',
        '',
        'When · What · Who',
        'Dec 25 · Launch day · Everyone',
        '',
        'const launch = "2026-12-25";',
        'A bold claim & a https://acme.example link.',
      ].join('\n'),
    );
  });

  it('keeps inline code as it is written, generics and pipes included', () => {
    expect(readableText('Use `Array<string>` or `a | b` for **now**.', 'markdown')).toBe('Use Array<string> or a | b for now.');
  });

  it('takes out tags hidden inside tags, so none comes back together', () => {
    expect(readableText('<scr<script>ipt>alert(1)</script>Safe <<b>i>text</i>', 'html')).not.toMatch(/<[a-z]/i);
    expect(readableText('<div>Know the trail</div>', 'html')).toBe('Know the trail');
  });

  it('leaves what only looks like marks', () => {
    expect(readableText('2 * 3 * 4 = 24, snake_case_name and a < b', 'markdown')).toBe('2 * 3 * 4 = 24, snake_case_name and a < b');
    expect(readableText('No front matter here.\n---\nAfter a rule.', 'markdown')).toBe('No front matter here.\nAfter a rule.');
  });

  it('reads HTML, a design’s artboard included, as its words', () => {
    const artboard =
      '<!doctype html><html><head><style>.x{color:red}</style><script>alert(1)</script></head>' +
      '<body><div class="frame"><h1>Fernway</h1><p>Know the trail before you go.</p><!-- note --><span>Now on</span> <b>iPhone</b>&nbsp;&mdash; free</div></body></html>';
    expect(readableText(artboard, 'html')).toBe('Fernway\nKnow the trail before you go.\nNow on iPhone — free');
  });

  it('reads JSON as its string values', () => {
    const json = '{\n  "name": "Fernway",\n  "tagline": "Know the trail before you go.",\n  "version": 3,\n  "tags": ["hiking", "maps"],\n  "logo": "data:image/png;base64,AAAA"\n}';
    expect(readableText(json, 'json')).toBe('Fernway · Know the trail before you go. · hiking · maps');
  });

  it('keeps plain text and code as they are', () => {
    expect(readableText('fn main() {\n    println!("**hi**");\n}', 'plain')).toBe('fn main() {\n    println!("**hi**");\n}');
  });

  it('decodes entities, leaving unknown ones', () => {
    expect(decodeEntities('&lt;b&gt; &#39;x&#x27; &unknown; &#0;')).toBe("<b> 'x' &unknown; &#0;");
  });
});
