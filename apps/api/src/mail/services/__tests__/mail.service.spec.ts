import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import type { MailCapsService } from '../mail-caps.service.js';
import { MailService } from '../mail.service.js';

const caps = { takeSend: async () => undefined } as unknown as MailCapsService;

describe('emails in the log', () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes one line per email the transport takes, with the alarm's token and no address or subject", async () => {
    const logged = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const mail = new MailService({ MAIL_FROM: 'Otterflo <hello@otterflo.test>', SMTP_URL: 'smtp://mail.otterflo.test:2525' } as Env, caps);
    const sent = vi.fn(async () => ({}));
    (mail as unknown as { transporter: { sendMail: typeof sent } }).transporter.sendMail = sent;
    await mail.send({ to: 'alex@acme.example', subject: 'Your sign-in code', text: '123456', html: '<p>123456</p>' });
    expect(sent).toHaveBeenCalledOnce();
    expect(logged.mock.calls.map((call) => String(call[0]))).toEqual(['Email sent metric=email_sent']);
  });

  it('writes no such line when the transport refuses it', async () => {
    const logged = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const mail = new MailService({ MAIL_FROM: 'Otterflo <hello@otterflo.test>', SMTP_URL: 'smtp://mail.otterflo.test:2525' } as Env, caps);
    (mail as unknown as { transporter: { sendMail: () => Promise<never> } }).transporter.sendMail = async () => {
      throw new Error('refused');
    };
    await expect(mail.send({ to: 'alex@acme.example', subject: 'Your sign-in code', text: '123456', html: '<p>123456</p>' })).rejects.toThrow('refused');
    expect(logged).not.toHaveBeenCalled();
  });
});

describe('Reply-To (contracts/product-api.md, "Reply-To")', () => {
  afterEach(() => vi.restoreAllMocks());
  const message = { to: 'alex@acme.example', subject: '123456 is your Otterflo code', text: '123456', html: '<p>123456</p>' };
  const outboxOf = async (env: Partial<Env>, extra: Partial<typeof message & { replyTo: string }> = {}) => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const mail = new MailService({ MAIL_FROM: 'Otterflo <hello@otterflo.test>', ...env } as Env, caps);
    await mail.send({ ...message, ...extra });
    return mail.outbox[0]!;
  };

  it('is MAIL_REPLY_TO, else the support inbox, else the alerts address', async () => {
    const all = { MAIL_REPLY_TO: 'replies@otterflo.test', SUPPORT_EMAIL: 'support@otterflo.test', ALERTS_EMAIL: 'alerts@otterflo.test' };
    expect((await outboxOf(all)).replyTo).toBe('replies@otterflo.test');
    expect((await outboxOf({ ...all, MAIL_REPLY_TO: undefined })).replyTo).toBe('support@otterflo.test');
    expect((await outboxOf({ ALERTS_EMAIL: 'alerts@otterflo.test' })).replyTo).toBe('alerts@otterflo.test');
  });

  it('is left out when none is set, and an email naming its own wins', async () => {
    expect(await outboxOf({})).toEqual(message);
    expect((await outboxOf({ ALERTS_EMAIL: 'alerts@otterflo.test' }, { replyTo: 'sam@acme.example' })).replyTo).toBe('sam@acme.example');
  });

  it('reaches the transport', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const mail = new MailService({ MAIL_FROM: 'Otterflo <hello@otterflo.test>', SMTP_URL: 'smtp://mail.otterflo.test:2525', SUPPORT_EMAIL: 'support@otterflo.test' } as Env, caps);
    const sent = vi.fn(async (_options: Record<string, unknown>) => ({}));
    (mail as unknown as { transporter: { sendMail: typeof sent } }).transporter.sendMail = sent;
    await mail.send(message);
    expect(sent.mock.calls[0]![0]).toMatchObject({ from: 'Otterflo <hello@otterflo.test>', to: 'alex@acme.example', replyTo: 'support@otterflo.test' });
  });
});
