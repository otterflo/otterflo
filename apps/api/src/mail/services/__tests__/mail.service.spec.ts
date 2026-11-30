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
