import { describe, expect, it } from 'vitest';
import { MAIL_ABILITIES, MAIL_APIS, MAIL_INPUTS, MAIL_SKUS, MailError, parseMailInput, type MailSku } from '../mail-client.js';

const ID = 'INBOX/1700000001/2';

const refusal = (sku: MailSku, input: unknown): string => {
  try {
    parseMailInput(sku, input);
  } catch (error) {
    expect(error).toBeInstanceOf(MailError);
    expect((error as MailError).code).toBe('bad_input');
    return (error as MailError).message;
  }
  throw new Error(`${sku} took ${JSON.stringify(input)}`);
};

describe('MAIL_APIS', () => {
  it('lists every API once, in order, with the abilities of the contract', () => {
    expect(MAIL_APIS.map((api) => api.sku)).toEqual([...MAIL_SKUS]);
    expect(Object.keys(MAIL_INPUTS).sort()).toEqual([...MAIL_SKUS].sort());
    const by = (ability: string) => MAIL_APIS.filter((api) => api.ability === ability).map((api) => api.sku);
    expect(by('read')).toEqual(['imap.folders', 'imap.search', 'imap.message', 'imap.thread', 'imap.mailbox_info']);
    expect(by('draft')).toEqual(['imap.create_draft']);
    expect(by('send')).toEqual(['imap.send', 'imap.reply', 'imap.forward']);
    expect(by('organize')).toEqual(['imap.move', 'imap.update_flags']);
    for (const api of MAIL_APIS) {
      expect(api.writes).toBe(api.ability !== 'read');
      expect(api.ability).toBe(MAIL_ABILITIES[api.sku]);
      expect(api.title).toMatch(/\(IMAP/);
      expect(api.summary.length).toBeGreaterThan(20);
      expect(api.notes.length).toBeGreaterThan(10);
    }
  });

  it('gives JSON schemas without the connection field', () => {
    for (const api of MAIL_APIS) {
      expect(api.inputSchema.type).toBe('object');
      expect(api.inputSchema.$schema).toBeUndefined();
      expect(Object.keys((api.inputSchema.properties ?? {}) as object)).not.toContain('connection');
      expect(api.inputSchema.additionalProperties).toBe(false);
      expect(api.outputSchema.type).toBe('object');
    }
    const search = MAIL_APIS.find((api) => api.sku === 'imap.search')!;
    expect(Object.keys(search.inputSchema.properties as object)).toEqual([
      'folder',
      'from',
      'to',
      'subject',
      'text',
      'since',
      'before',
      'unseen',
      'flagged',
      'limit',
      'cursor',
    ]);
    // Defaults make a field optional for the caller.
    expect(search.inputSchema.required ?? []).toEqual([]);
    const send = MAIL_APIS.find((api) => api.sku === 'imap.send')!;
    expect(send.inputSchema.required).toEqual(['to', 'subject']);
    expect(Object.keys(send.outputSchema.properties as object)).toEqual(['sent', 'messageId', 'accepted', 'rejected', 'filed', 'sentId']);
  });

  it('has examples that pass their own validation', () => {
    for (const api of MAIL_APIS) {
      expect(api.examples.length).toBeGreaterThan(0);
      for (const example of api.examples) expect(() => parseMailInput(api.sku, example.input)).not.toThrow();
    }
  });
});

describe('parseMailInput', () => {
  it('refuses unknown fields, the connection one included', () => {
    expect(refusal('imap.folders', { connection: 'conn_1' })).toBe('Unknown field: connection. Otterflo picks the mailbox: name it with plugin.');
    expect(refusal('imap.mailbox_info', { verbose: true })).toBe('Unknown field: verbose.');
    expect(refusal('imap.search', { folder: 'INBOX', query: 'x' })).toBe('Unknown field: query.');
  });

  it('refuses an API it does not have', () => {
    expect(refusal('imap.delete' as MailSku, {})).toBe("imap.delete isn't an API of this mailbox.");
  });

  it('imap.folders and imap.mailbox_info take nothing', () => {
    expect(parseMailInput('imap.folders', {})).toEqual({});
    expect(parseMailInput('imap.mailbox_info', undefined)).toEqual({});
  });

  it('imap.search', () => {
    expect(parseMailInput('imap.search', {})).toEqual({ folder: 'INBOX', limit: 20 });
    expect(parseMailInput('imap.search', { folder: ' Archive ', from: 'riley', since: '2026-11-01', unseen: true })).toMatchObject({
      folder: 'Archive',
      from: 'riley',
      since: '2026-11-01',
      unseen: true,
    });
    expect(refusal('imap.search', { limit: 0 })).toContain('limit:');
    expect(refusal('imap.search', { limit: 101 })).toContain('limit:');
    expect(refusal('imap.search', { since: '2026-13-01' })).toContain('since:');
    expect(refusal('imap.search', { before: 'yesterday' })).toContain('before:');
    expect(refusal('imap.search', { unseen: 'yes' })).toContain('unseen:');
    expect(refusal('imap.search', { from: ' ' })).toContain('from:');
    expect(refusal('imap.search', { cursor: '' })).toContain('cursor:');
  });

  it('imap.message', () => {
    expect(parseMailInput('imap.message', { id: ID })).toEqual({ id: ID, maxBodyChars: 50_000 });
    expect(parseMailInput('imap.message', { id: 'Archive/2026/1700000005/7' })).toMatchObject({ id: 'Archive/2026/1700000005/7' });
    expect(refusal('imap.message', {})).toContain('id:');
    expect(refusal('imap.message', { id: 'INBOX/7' })).toBe('id: Not a message id.');
    expect(refusal('imap.message', { id: ID, maxBodyChars: 50 })).toContain('maxBodyChars:');
  });

  it('imap.thread', () => {
    expect(parseMailInput('imap.thread', { id: ID })).toEqual({ id: ID, limit: 25 });
    expect(refusal('imap.thread', { id: ID, limit: 51 })).toContain('limit:');
  });

  it('imap.create_draft', () => {
    expect(parseMailInput('imap.create_draft', { subject: 'Pricing', text: 'Hi' })).toEqual({ to: [], subject: 'Pricing', text: 'Hi' });
    expect(refusal('imap.create_draft', { subject: 'Pricing' })).toBe('text: Give a text or an html body (or both).');
    expect(refusal('imap.create_draft', { subject: 'Two\nlines', text: 'Hi' })).toBe('subject: A subject has no line breaks.');
    expect(refusal('imap.create_draft', { text: 'Hi' })).toContain('subject:');
  });

  it('imap.send', () => {
    const base = { to: ['riley@northwind.example'], subject: 'Pricing', text: 'Hi' };
    expect(parseMailInput('imap.send', base)).toEqual({ ...base, saveToSent: true });
    expect(parseMailInput('imap.send', { ...base, html: '<p>Hi</p>', saveToSent: false }).saveToSent).toBe(false);
    expect(refusal('imap.send', { ...base, to: [] })).toContain('to:');
    expect(refusal('imap.send', { ...base, to: ['not-an-address'] })).toContain('to.0:');
    expect(refusal('imap.send', { ...base, replyTo: 'nobody' })).toContain('replyTo:');
    const many = Array.from({ length: 60 }, (_, i) => `person${i}@acme.example`);
    expect(refusal('imap.send', { ...base, to: many, cc: many })).toBe('to: At most 100 recipients in all.');
    const attachment = { filename: 'notes.txt', contentBase64: Buffer.from('hello').toString('base64') };
    expect(parseMailInput('imap.send', { ...base, attachments: [attachment] }).attachments).toEqual([{ ...attachment, mimeType: 'application/octet-stream' }]);
    expect(refusal('imap.send', { ...base, attachments: [{ ...attachment, filename: '../notes.txt' }] })).toContain('A file name has no slashes');
    expect(refusal('imap.send', { ...base, attachments: [{ ...attachment, contentBase64: 'not base64!' }] })).toContain('Base64 only.');
    expect(refusal('imap.send', { ...base, attachments: [{ ...attachment, mimeType: 'pdf' }] })).toContain('A MIME type looks like');
    expect(refusal('imap.send', { ...base, attachments: [{ ...attachment, path: '/etc/passwd' }] })).toBe('Unknown field: path.');
  });

  it('imap.reply', () => {
    expect(parseMailInput('imap.reply', { id: ID, text: 'Thanks' })).toEqual({ id: ID, text: 'Thanks', replyAll: false, saveToSent: true });
    expect(refusal('imap.reply', { id: ID })).toBe('text: Give a text or an html body (or both).');
    const many = Array.from({ length: 51 }, (_, i) => `person${i}@acme.example`);
    expect(refusal('imap.reply', { id: ID, text: 'Thanks', cc: many })).toContain('cc:');
  });

  it('imap.forward', () => {
    expect(parseMailInput('imap.forward', { id: ID, to: ['sam@acme.example'] })).toEqual({
      id: ID,
      to: ['sam@acme.example'],
      includeAttachments: true,
      saveToSent: true,
    });
    expect(refusal('imap.forward', { id: ID })).toContain('to:');
    expect(refusal('imap.forward', { id: ID, to: ['sam@acme.example'], note: 'x'.repeat(100_001) })).toContain('note:');
  });

  it('imap.move', () => {
    expect(parseMailInput('imap.move', { ids: [ID], to: 'archive' })).toEqual({ ids: [ID], to: 'archive' });
    expect(refusal('imap.move', { ids: [], to: 'archive' })).toContain('ids:');
    expect(refusal('imap.move', { ids: Array.from({ length: 101 }, () => ID), to: 'archive' })).toContain('ids:');
    expect(refusal('imap.move', { ids: [ID] })).toContain('to:');
  });

  it('imap.update_flags', () => {
    expect(parseMailInput('imap.update_flags', { ids: [ID], add: ['seen', '$Important'] })).toEqual({ ids: [ID], add: ['seen', '$Important'] });
    expect(refusal('imap.update_flags', { ids: [ID] })).toBe('add: Give at least one flag to add or remove.');
    expect(refusal('imap.update_flags', { ids: [ID], add: ['not a flag'] })).toContain('A flag is seen, flagged, answered, draft');
  });

  it('says at most three problems, on one line', () => {
    const message = refusal('imap.send', { to: ['x'], cc: ['y'], bcc: ['z'], subject: 'a\nb' });
    expect(message).not.toMatch(/[\r\n]/);
    expect(message).toMatch(/\(and \d+ more\)$/);
  });
});
