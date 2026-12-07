import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import type { AuthMailer } from '../../auth/lib/auth.options.js';
import { LOG_METRICS } from '../../common/lib/log-metrics.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { replyTo } from '../lib/addresses.js';
import { MailCapsService } from './mail-caps.service.js';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where a reply goes: the deployment's Reply-To unless the email names its own (feedback's is its sender). */
  replyTo?: string;
  attachments?: MailAttachment[];
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function render(lines: string[], action: { label: string; url: string }): Pick<MailMessage, 'text' | 'html'> {
  const text = [...lines, '', `${action.label}: ${action.url}`, '', 'Otterflo'].join('\n');
  const html = [
    '<div style="font-family: Inter, system-ui, sans-serif; font-size: 15px; line-height: 1.5; color: #1d1d1f">',
    ...lines.map((line) => `<p>${escapeHtml(line)}</p>`),
    `<p><a href="${escapeHtml(action.url)}" style="color: #4f46e5">${escapeHtml(action.label)}</a></p>`,
    '<p style="color: #6e6e73">Otterflo</p>',
    '</div>',
  ].join('\n');
  return { text, html };
}

/**
 * Sends email over SMTP_URL (Mailpit in development). Without SMTP_URL, emails are written
 * to the log and kept in `outbox`, which is how the tests read them. Every email counts against
 * the deployment's daily ceiling (MAIL_DAILY_LIMIT; mail-caps.ts), written to the outbox or not,
 * and carries the deployment's Reply-To when it has one (contracts/product-api.md, "Reply-To").
 */
@Injectable()
export class MailService implements AuthMailer, OnApplicationShutdown {
  private readonly logger = new Logger(MailService.name);
  private readonly from: string;
  private readonly replyTo: string | null;
  private readonly transporter: Transporter | null;
  readonly outbox: MailMessage[] = [];

  constructor(
    @InjectEnv() env: Env,
    private readonly caps: MailCapsService,
  ) {
    this.from = env.MAIL_FROM;
    this.replyTo = replyTo(env);
    this.transporter = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;
  }

  /** Throws MailCapError past the daily ceiling: nothing is sent. */
  async send(input: MailMessage): Promise<void> {
    await this.caps.takeSend();
    const reply = input.replyTo ?? this.replyTo;
    const message: MailMessage = reply ? { ...input, replyTo: reply } : input;
    if (!this.transporter) {
      this.outbox.push(message);
      this.logger.log(`Email to ${message.to}: ${message.subject}\n${message.text}`);
      return;
    }
    await this.transporter.sendMail({ from: this.from, ...message });
    // Counted by the operator's emails-an-hour alarm; never the address or the subject.
    this.logger.log(`Email sent ${LOG_METRICS.emailSent}`);
  }

  /** Sends without throwing, for emails sent in the background. */
  private async sendQuietly(message: MailMessage): Promise<void> {
    try {
      await this.send(message);
    } catch (error) {
      this.logger.error(`Could not send "${message.subject}" to ${message.to}: ${String(error)}`);
    }
  }

  sendVerifyEmail(to: string, { name, url }: { name: string; url: string }) {
    return this.sendQuietly({
      to,
      subject: 'Confirm your email for Otterflo',
      ...render([`Hi ${name || 'there'},`, 'Confirm your email address to finish setting up your account.'], {
        label: 'Confirm email',
        url,
      }),
    });
  }

  sendResetPassword(to: string, { name, url }: { name: string; url: string }) {
    return this.sendQuietly({
      to,
      subject: 'Reset your Otterflo password',
      ...render(
        [`Hi ${name || 'there'},`, 'Someone asked to reset your password. If it was you, choose a new one below.'],
        { label: 'Reset password', url },
      ),
    });
  }

  /** Throws, so the person inviting sees an error when the invitation can't be sent. */
  async sendInvitation(
    to: string,
    { inviterName, workspaceName, role, url }: { inviterName: string; workspaceName: string; role: string; url: string },
  ) {
    await this.send({
      to,
      subject: `${inviterName} invited you to ${workspaceName} on Otterflo`,
      ...render([`${inviterName} invited you to join ${workspaceName} as ${role === 'admin' ? 'an admin' : `a ${role}`}.`], {
        label: 'Accept the invitation',
        url,
      }),
    });
  }

  /**
   * Someone asks to join a workspace (contracts/product-api.md, "Asking to join"): to one of its
   * owners and admins, with a link to its Inbox. Never throws: the request stands either way.
   */
  sendJoinRequest(
    to: string,
    { personName, personEmail, workspaceName, url }: { personName: string; personEmail: string; workspaceName: string; url: string },
  ) {
    const who = personName && personName !== personEmail ? `${personName} (${personEmail})` : personEmail;
    return this.sendQuietly({
      to,
      subject: `${personName || personEmail} asked to join ${workspaceName} on Otterflo`,
      ...render([`${who} asked to join ${workspaceName}.`, 'Approve or deny the request in your Inbox. Only approve people you know.'], {
        label: 'Open the Inbox',
        url,
      }),
    });
  }

  /** A request to join was approved: to the person, with a link to the workspace. Never throws. */
  sendJoinApproved(to: string, { name, workspaceName, url }: { name: string; workspaceName: string; url: string }) {
    return this.sendQuietly({
      to,
      subject: `You're in ${workspaceName} on Otterflo`,
      ...render([`Hi ${name || 'there'},`, `Your request to join ${workspaceName} was approved.`], { label: `Open ${workspaceName}`, url }),
    });
  }

  /** The code that signs someone up or in (contracts/onboarding.md, "Sign up"). Never logged elsewhere. */
  sendSignInCode(to: string, { code, minutes }: { code: string; minutes: number }) {
    const lines = [`Your Otterflo code is ${code}.`, `Type it where you signed up. It works for ${minutes} minutes.`, "If you didn't ask for it, you can ignore this email."];
    return this.sendQuietly({
      to,
      subject: `${code} is your Otterflo code`,
      text: [...lines, '', 'Otterflo'].join('\n'),
      html: [
        '<div style="font-family: Inter, system-ui, sans-serif; font-size: 15px; line-height: 1.5; color: #1d1d1f">',
        `<p>Your Otterflo code is</p><p style="font-size: 28px; font-weight: 600; letter-spacing: 0.2em">${escapeHtml(code)}</p>`,
        ...lines.slice(1).map((line) => `<p>${escapeHtml(line)}</p>`),
        '<p style="color: #6e6e73">Otterflo</p>',
        '</div>',
      ].join('\n'),
    });
  }

  onApplicationShutdown(): void {
    this.transporter?.close();
  }
}
