import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { Parser } from 'htmlparser2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { feedbackEmail } from '../../../feedback/lib/feedback-email.js';
import type { MailCapsService } from '../../services/mail-caps.service.js';
import { type MailMessage, MailService } from '../../services/mail.service.js';
import { EMAIL_LOGO_PATH, nameLine } from '../email-html.js';

const WEB_URL = 'https://app.acme.example';
const LOGO = `${WEB_URL}${EMAIL_LOGO_PATH}`;

/** An email as a mail app draws it: its tags, its links and pictures, and its words, one line per block. */
function drawn(html: string) {
  const tags: string[] = [];
  const links: string[] = [];
  const pictures: Array<Record<string, string>> = [];
  let words = '';
  const parser = new Parser({
    onopentag(name, attributes) {
      tags.push(name);
      if (name === 'a') links.push(attributes.href!);
      if (name === 'img') pictures.push(attributes);
    },
    ontext: (text) => (words += text),
    onclosetag: (name) => (words += ['p', 'td', 'pre'].includes(name) ? '\n' : ''),
  });
  parser.write(html);
  parser.end();
  return { tags, links, pictures, lines: words.split('\n').map((line) => line.trim()).filter(Boolean) };
}

/** Names as people who mean harm would choose them, and how each reads on one line. */
const NAMES: Array<[given: string, shown: string]> = [
  ['Acme', 'Acme'],
  ['<b>x</b>', '<b>x</b>'],
  ['"Acme" <a@b.example>', '"Acme" <a@b.example>'],
  ['</td></table><a href="https://elsewhere.example">Click', '</td></table><a href="https://elsewhere.example">Click'],
  ['<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>'],
  ['&lt;b&gt; & \'co\'', '&lt;b&gt; & \'co\''],
  ['Acme\r\n\r\nOtterflo\u2028Your password is out', 'Acme Otterflo Your password is out'],
  ['Acme \u202egnp.exe\u2066\u200f', 'Acme gnp.exe'],
];

describe('emails', () => {
  afterEach(() => vi.restoreAllMocks());

  const url = `${WEB_URL}/invite/5b0f2c6e?a=1&b=2`;
  /** Each email that goes out, with a person's and a workspace's name in it, and what it asks for. */
  const EMAILS: Record<string, { send: (mail: MailService, person: string, workspace: string) => Promise<void>; says: string; link: string | null }> = {
    'confirm your email': { send: (mail, name) => mail.sendVerifyEmail('alex@acme.example', { name, url }), says: 'Confirm your email address', link: 'Confirm email' },
    'reset your password': { send: (mail, name) => mail.sendResetPassword('alex@acme.example', { name, url }), says: 'choose a new one below', link: 'Reset password' },
    invitation: {
      send: (mail, inviterName, workspaceName) => mail.sendInvitation('sam@acme.example', { inviterName, workspaceName, role: 'member', url }),
      says: 'invited you to join',
      link: 'Accept the invitation',
    },
    'request to join': {
      send: (mail, personName, workspaceName) => mail.sendJoinRequest('alex@acme.example', { personName, personEmail: 'sam@acme.example', workspaceName, url }),
      says: 'Approve or deny the request in your Inbox',
      link: 'Open the Inbox',
    },
    'request approved': {
      send: (mail, name, workspaceName) => mail.sendJoinApproved('sam@acme.example', { name, workspaceName, url }),
      says: 'was approved',
      link: 'Open ',
    },
    'sign-in code': { send: (mail) => mail.sendSignInCode('alex@acme.example', { code: '482913', minutes: 10 }), says: 'Type it where you signed up', link: null },
  };
  const sent = async (email: string, person = 'Alex Morgan', workspace = 'Acme'): Promise<MailMessage> => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const mail = new MailService({ MAIL_FROM: 'Otterflo <hello@otterflo.test>', WEB_URL } as Env, { takeSend: async () => undefined } as unknown as MailCapsService);
    await EMAILS[email]!.send(mail, person, workspace);
    return mail.outbox[0]!;
  };

  for (const [email, { says, link }] of Object.entries(EMAILS)) {
    it(`"${email}" says who it is from and what to do, with its picture, without it and as plain text`, async () => {
      const { html, text } = await sent(email);
      const { pictures, lines, links } = drawn(html);
      expect(pictures).toEqual([expect.objectContaining({ src: LOGO, alt: 'Otterflo', width: '167', height: '36' })]);
      // The words alone, as a mail app that keeps pictures back shows them.
      expect(lines.at(-1)).toBe('Otterflo');
      expect(lines.join('\n')).toContain(says);
      expect(links).toEqual(link ? [url] : []);
      if (link) expect(lines.some((line) => line.startsWith(link))).toBe(true);
      expect(text).toContain(says);
      expect(text).toMatch(/\n\nOtterflo$/);
      if (link) expect(text).toMatch(new RegExp(`^${link}.*: ${url.replaceAll('?', '\\?')}$`, 'm'));
      // Black on white in dark mode too: both are given, so no app changes one alone.
      expect(html).toMatch(/<meta name="color-scheme" content="light">/);
      expect(html).toMatch(/background-color: #ffffff; color: #1d1d1f/);
    });

    it(`"${email}" shows names as they were typed, on one line, and never as markup`, async () => {
      const plain = drawn((await sent(email)).html);
      const rows = (await sent(email)).text.split('\n').length;
      for (const [name, shown] of NAMES) {
        const { subject, html, text } = await sent(email, name, name);
        const { tags, links, pictures, lines } = drawn(html);
        expect([tags, links, pictures.length], name).toEqual([plain.tags, plain.links, 1]);
        expect(text.split('\n'), name).toHaveLength(rows);
        expect(subject + text, name).not.toMatch(/[\r\u2028\u202a-\u202e\u2066-\u2069]/);
        if (email === 'sign-in code') continue;
        expect(lines.join('\n'), name).toContain(shown);
        expect(text, name).toContain(shown);
      }
    });
  }

  it('still reads as a sentence when a name says nothing', async () => {
    // The last three are characters that draw nothing: a zero-width space, a Hangul filler, a braille blank.
    for (const name of ['', '  ', '\u202e\u2066', '\n', '\u200b\u200d', '\u3164', '\u2800']) {
      expect((await sent('confirm your email', name)).text).toMatch(/^Hi there,\n/);
      expect((await sent('invitation', name, name)).subject).toBe('Someone invited you to a workspace on Otterflo');
      expect((await sent('request to join', name, name)).subject).toBe('sam@acme.example asked to join your workspace on Otterflo');
      expect((await sent('request approved', name, name)).text).toContain('Your request to join the workspace was approved.\n\nOpen the workspace: ');
    }
  });

  it('the feedback email has the same picture, and says whom a reply goes to', () => {
    const { subject, html, text } = feedbackEmail(
      {
        id: '5b0f2c6e-0000-4000-8000-000000000001',
        kind: 'bug',
        message: '<b>It</b> stopped.\nTwice.',
        person: { name: 'Sam\u2028Taylor <b>', email: 'sam@acme.example' },
        workspace: { id: '0b9c6c1e-0000-4000-8000-000000000002', name: '"Acme" <a@b.example>\n\nFrom: Dana', slug: 'acme' },
        page: null,
        appVersion: null,
        consoleNote: null,
        screenshot: null,
        createdAt: new Date('2026-12-06T18:00:00.000Z'),
      },
      WEB_URL,
    );
    const { pictures, lines, tags } = drawn(html);
    expect(pictures).toEqual([expect.objectContaining({ src: LOGO, alt: 'Otterflo' })]);
    expect(tags).not.toContain('b');
    expect(lines.at(-1)).toBe('Reply to this email to answer Sam Taylor <b>.');
    expect(text.split('\n').at(-1)).toBe('Reply to this email to answer Sam Taylor <b>.');
    expect(text).toContain('\nWorkspace: "Acme" <a@b.example> From: Dana (acme, ');
    expect(subject).toBe('Bug report from Sam Taylor <b> ("Acme" <a@b.example> From: Dana)');
    // Long words break in every email; the facts' labels stay whole.
    expect(html).toMatch(/word-break: break-word/);
    expect(html.match(/<td style="[^"]*white-space: nowrap[^"]*">/g)).toHaveLength(6);
  });

  it('breaks a name or an address that is one long word, so a phone shows every line whole', async () => {
    // Without it the table grows to the longest word, and the lines around it with it.
    for (const email of Object.keys(EMAILS)) expect((await sent(email)).html, email).toMatch(/<td style="[^"]*word-break: break-word/);
  });

  it('the web app serves the picture', () => {
    const picture = readFileSync(new URL(`../../../../../web/public${EMAIL_LOGO_PATH}`, import.meta.url));
    expect(picture.subarray(1, 4).toString()).toBe('PNG');
    // Twice the size it is shown at, and no transparency: color type 2.
    expect([picture.readUInt32BE(16), picture.readUInt32BE(20), picture[25]]).toEqual([334, 72, 2]);
  });
});

describe('a name in an email', () => {
  it('is one line, without characters that turn text around', () => {
    expect(nameLine('  Acme\t\tStudio \n')).toBe('Acme Studio');
    expect(nameLine('Dana\r\nBcc: x@elsewhere.example')).toBe('Dana Bcc: x@elsewhere.example');
    expect(nameLine('\u202eemca\u202c \u2067x\u2069\u200f\u061c')).toBe('emca x');
    // Emoji and scripts written from the right keep what holds them together.
    expect(nameLine('👩‍💻 אקמי')).toBe('👩‍💻 אקמי');
  });
});
