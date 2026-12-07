import { describe, expect, it } from 'vitest';
import { lookUpMailSettings, mailDomain, type MailResolver } from '../lookup.js';

/** DNS as a table: SRV and MX records by name, and the names that have an address. */
function dns(table: { srv?: Record<string, Array<{ name: string; port: number; priority?: number; weight?: number }>>; mx?: Record<string, string[]>; hosts?: string[] }): MailResolver & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    srv: async (name) => {
      asked.push(name);
      const found = table.srv?.[name];
      if (!found) throw Object.assign(new Error('queryNotFound'), { code: 'ENOTFOUND' });
      return found.map((record) => ({ priority: 10, weight: 0, ...record }));
    },
    mx: async (name) => {
      asked.push(`mx:${name}`);
      return (table.mx?.[name] ?? []).map((exchange, priority) => ({ exchange, priority }));
    },
    exists: async (name) => {
      asked.push(`a:${name}`);
      return table.hosts?.includes(name) ?? false;
    },
  };
}

describe("the server's own mail-settings lookup", () => {
  it('reads only addresses', () => {
    expect(mailDomain('Sales@Acme.Example')).toBe('acme.example');
    for (const wrong of ['acme.example', 'a@b', 'a b@acme.example', '@acme.example']) expect(mailDomain(wrong)).toBeNull();
  });

  it('knows the big providers without asking DNS, and offers their own sign-in only where it works', async () => {
    const none = dns({});
    const gmail = await lookUpMailSettings('riley@gmail.com', none);
    expect(gmail).toMatchObject({ route: 'imap', provider: 'Gmail', source: 'preset', useProvider: null, imap: { host: 'imap.gmail.com', port: 993, security: 'tls' }, auth: { kind: 'app_password' } });
    expect((await lookUpMailSettings('riley@gmail.com', none, new Set(['gmail']))).useProvider).toBe('gmail');
    // Microsoft takes no passwords over IMAP; its own sign-in is offered only where the connect service has it.
    expect(await lookUpMailSettings('riley@outlook.com', none)).toMatchObject({ route: 'use_oauth', useProvider: null, imap: null });
    expect((await lookUpMailSettings('riley@outlook.com', none, new Set(['microsoft']))).useProvider).toBe('microsoft');
    expect(await lookUpMailSettings('riley@icloud.com', none)).toMatchObject({ imap: { host: 'imap.mail.me.com' }, smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' } });
    expect(await lookUpMailSettings('riley@proton.me', none)).toMatchObject({ route: 'unsupported', provider: 'Proton Mail' });
    expect(none.asked).toEqual([]);
  });

  it("reads the domain's SRV records first, TLS before STARTTLS", async () => {
    const found = await lookUpMailSettings(
      'sales@acme.example',
      dns({
        srv: {
          '_imap._tcp.acme.example': [{ name: 'mail.acme.example', port: 143 }],
          '_imaps._tcp.acme.example': [
            { name: 'backup.acme.example', port: 993, priority: 20 },
            { name: 'imap.acme.example.', port: 993, priority: 10 },
          ],
          '_submission._tcp.acme.example': [{ name: 'smtp.acme.example', port: 587 }],
        },
      }),
    );
    expect(found).toMatchObject({ route: 'imap', source: 'srv', imap: { host: 'imap.acme.example', port: 993, security: 'tls' }, smtp: { host: 'smtp.acme.example', port: 587, security: 'starttls' } });
    // RFC 6186's "." says there is none.
    const none = await lookUpMailSettings('sales@acme.example', dns({ srv: { '_imaps._tcp.acme.example': [{ name: '.', port: 0 }] } }));
    expect(none.source).not.toBe('srv');
  });

  it('knows who hosts a domain by its MX hosts', async () => {
    const workspace = await lookUpMailSettings('sales@acme.example', dns({ mx: { 'acme.example': ['aspmx.l.google.com.'] } }), new Set(['gmail']));
    expect(workspace).toMatchObject({ route: 'imap', provider: 'Google Workspace', source: 'mx', useProvider: 'gmail', imap: { host: 'imap.gmail.com' } });
    expect(await lookUpMailSettings('sales@acme.example', dns({ mx: { 'acme.example': ['acme-example.mail.protection.outlook.com'] } }))).toMatchObject({ route: 'use_oauth', provider: 'Microsoft 365', useProvider: null });
    expect(await lookUpMailSettings('sales@acme.example', dns({ mx: { 'acme.example': ['in1-smtp.messagingengine.com'] } }))).toMatchObject({ provider: 'Fastmail', imap: { host: 'imap.fastmail.com' } });
  });

  it('guesses only names that exist, and says when it found nothing', async () => {
    expect(await lookUpMailSettings('sales@acme.example', dns({ hosts: ['imap.acme.example'] }))).toMatchObject({ source: 'guess', imap: { host: 'imap.acme.example', port: 993 }, smtp: { host: 'smtp.acme.example', port: 465 } });
    expect(await lookUpMailSettings('sales@acme.example', dns({ hosts: ['mail.acme.example'] }))).toMatchObject({ source: 'guess', imap: { host: 'mail.acme.example' }, smtp: { host: 'mail.acme.example' } });
    expect(await lookUpMailSettings('sales@acme.example', dns({}))).toMatchObject({ route: 'unsupported', source: null, imap: null });
  });
});
