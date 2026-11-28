import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { invalid } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { deriveSecretKek, openSecretValue, sealSecretValue } from '../../secrets/lib/secret-crypto.js';
import { FakeMailClient } from '../lib/mail/fake-mail-client.js';
import { ImapMailClient } from '../lib/mail/imap-mail-client.js';
import type { MailClient, MailLogin } from '../lib/mail/mail-client.js';
import type { AccountMail } from '../entities/plugin-account.entity.js';

/** The IMAP login a form sends (PrimaryAPI's ImapCredentialsSchema), checked. */
export interface MailForm {
  email: string;
  displayName?: string;
  password: string;
  imap: { host: string; port: 993 | 143; security: 'tls' | 'starttls'; username?: string };
  smtp?: { host: string; port: 465 | 587; security: 'tls' | 'starttls'; username?: string; password?: string };
}

const HOST = /^[A-Za-z0-9.:[\]-]{1,253}$/;
const PASSWORD = /^[\x20-\x7E]{1,512}$/;

/** Checks an IMAP form the way PrimaryAPI does, so the same body works for both: 400 otherwise. */
export function parseMailForm(raw: { email?: unknown; displayName?: unknown; password?: unknown; imap?: unknown; smtp?: unknown }): MailForm {
  const fail = (message: string) => invalid(message, { field: 'mail' });
  const email = typeof raw.email === 'string' ? raw.email.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw fail('Give the mailbox’s email address.');
  if (typeof raw.password !== 'string' || !PASSWORD.test(raw.password)) throw fail('Give its app password (1 to 512 plain characters).');
  const displayName = raw.displayName === undefined || raw.displayName === null ? undefined : String(raw.displayName).trim();
  if (displayName !== undefined && (!displayName || displayName.length > 120 || /[\r\n]/.test(displayName))) throw fail('A display name is one line, at most 120 characters.');
  const imap = raw.imap as Record<string, unknown> | undefined;
  if (!imap || typeof imap !== 'object') throw fail('Give the incoming server.');
  const imapHost = typeof imap.host === 'string' ? imap.host.trim() : '';
  if (!HOST.test(imapHost)) throw fail('Give the incoming server’s name, such as imap.acme.example.');
  if (!((imap.port === 993 && imap.security === 'tls') || (imap.port === 143 && imap.security === 'starttls'))) throw fail('Use port 993 with SSL/TLS or port 143 with STARTTLS.');
  const imapUser = imap.username === undefined || imap.username === null ? undefined : String(imap.username).trim();
  if (imapUser !== undefined && (!imapUser || imapUser.length > 254)) throw fail('A username is 1 to 254 characters.');
  let smtp: MailForm['smtp'];
  if (raw.smtp !== undefined && raw.smtp !== null) {
    const s = raw.smtp as Record<string, unknown>;
    const host = typeof s.host === 'string' ? s.host.trim() : '';
    if (!HOST.test(host)) throw fail('Give the sending server’s name, such as smtp.acme.example.');
    if (!((s.port === 465 && s.security === 'tls') || (s.port === 587 && s.security === 'starttls'))) throw fail('Use port 465 with SSL/TLS or port 587 with STARTTLS for sending.');
    const username = s.username === undefined || s.username === null ? undefined : String(s.username).trim();
    if (s.password !== undefined && s.password !== null && (typeof s.password !== 'string' || !PASSWORD.test(s.password))) throw fail('The sending password is 1 to 512 plain characters.');
    smtp = { host, port: s.port, security: s.security, ...(username ? { username } : {}), ...(typeof s.password === 'string' ? { password: s.password } : {}) } as MailForm['smtp'];
  }
  return {
    email,
    ...(displayName ? { displayName } : {}),
    password: raw.password,
    imap: { host: imapHost, port: imap.port as 993 | 143, security: imap.security as 'tls' | 'starttls', ...(imapUser ? { username: imapUser } : {}) },
    ...(smtp ? { smtp } : {}),
  };
}

/** What a direct mailbox keeps of its form: hosts and usernames, never passwords. */
export const mailOf = (form: MailForm): AccountMail => ({
  email: form.email,
  displayName: form.displayName ?? null,
  imap: { host: form.imap.host, port: form.imap.port, security: form.imap.security, username: form.imap.username ?? null },
  smtp: form.smtp ? { host: form.smtp.host, port: form.smtp.port, security: form.smtp.security, username: form.smtp.username ?? null } : null,
});

/**
 * Otterflo's own IMAP and SMTP client for mailboxes on a self-hosted server
 * (contracts/plugins.md, "IMAP mailboxes"; `IMAP_PLUGIN=direct`), or the fake (`fake`). The
 * passwords are sealed with the secrets' crypto, bound to their account, and opened only to call.
 */
@Injectable()
export class MailClientService implements OnApplicationShutdown {
  readonly client: MailClient | null;
  /** The fake, when `IMAP_PLUGIN=fake`: tests read and drive it. */
  readonly fake: FakeMailClient | null;
  private readonly kek: Buffer;

  constructor(@InjectEnv() private readonly env: Env) {
    this.kek = deriveSecretKek(env.BETTER_AUTH_SECRET);
    if (env.IMAP_PLUGIN === 'fake') {
      this.fake = new FakeMailClient({ allowPrivateHosts: env.ALLOW_PRIVATE_MAIL_HOSTS });
      this.client = this.fake;
    } else {
      this.fake = null;
      this.client = env.IMAP_PLUGIN === 'direct' ? new ImapMailClient({ allowPrivateHosts: env.ALLOW_PRIVATE_MAIL_HOSTS }) : null;
    }
  }

  /** IMAP mailboxes run on this server (not through PrimaryAPI). */
  get direct(): boolean {
    return this.client !== null;
  }

  seal(accountId: string, which: 'mail-password' | 'smtp-password', value: string): string {
    return sealSecretValue(value, this.kek, `plugin-account:${accountId}:${which}`);
  }

  /** A direct mailbox's login, its passwords opened. Throws when they can't be opened. */
  login(account: { id: string; mail: AccountMail | null; password_sealed: string | null; smtp_password_sealed: string | null }): MailLogin {
    if (!account.mail || !account.password_sealed) throw new Error('This mailbox has no saved login.');
    const password = openSecretValue(account.password_sealed, this.kek, `plugin-account:${account.id}:mail-password`);
    const smtpPassword = account.smtp_password_sealed ? openSecretValue(account.smtp_password_sealed, this.kek, `plugin-account:${account.id}:smtp-password`) : undefined;
    const mail = account.mail;
    return {
      email: mail.email,
      ...(mail.displayName ? { displayName: mail.displayName } : {}),
      password,
      imap: { host: mail.imap.host, port: mail.imap.port as 993 | 143, security: mail.imap.security, ...(mail.imap.username ? { username: mail.imap.username } : {}) },
      ...(mail.smtp
        ? {
            smtp: {
              host: mail.smtp.host,
              port: mail.smtp.port as 465 | 587,
              security: mail.smtp.security,
              ...(mail.smtp.username ? { username: mail.smtp.username } : {}),
              ...(smtpPassword ? { password: smtpPassword } : {}),
            },
          }
        : {}),
    };
  }

  async onApplicationShutdown(): Promise<void> {
    const closable = this.client as { close?: () => Promise<void> | void } | null;
    await closable?.close?.();
  }
}
