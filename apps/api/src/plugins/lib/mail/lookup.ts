// The server's own mail-settings lookup (contracts/plugins.md, "The settings lookup"), for a
// self-hosted server not linked to Otterflo Cloud: a short list of well-known providers, then the
// domain's own DNS (RFC 6186 SRV records, then what its MX hosts say), then a guess. Names only:
// it resolves DNS records and never connects to a mail server. The answer has the shape of the
// connect service's `POST /v1/mail-discovery`. Framework-free.

export type MailSecurity = 'tls' | 'starttls';

export interface DiscoveredServer {
  host: string;
  port: number;
  security: MailSecurity;
  /** Present when the source names it; else the email is the username. */
  username?: string;
}

/** As the connect service answers `POST /v1/mail-discovery` (its `MailDiscoveryResponseSchema`). */
export interface MailDiscovery {
  /** `imap`: the form, prefilled. `use_oauth`: connect `useProvider` instead. `unsupported`: no IMAP for it. */
  route: 'imap' | 'use_oauth' | 'unsupported';
  /** The mail provider's name, when known ("Fastmail"). */
  provider: string | null;
  /** A provider id of the connect service, offered only where it connects here. */
  useProvider: string | null;
  /** Where the settings came from. */
  source: 'preset' | 'ispdb' | 'mx' | 'srv' | 'autoconfig' | 'guess' | null;
  imap: DiscoveredServer | null;
  smtp: DiscoveredServer | null;
  auth: { kind: 'app_password' | 'password'; helpUrl: string | null; steps: string[] };
}

/** The DNS the lookup reads; `node:dns/promises` in the service, a table in tests. */
export interface MailResolver {
  srv(name: string): Promise<Array<{ name: string; port: number; priority: number; weight: number }>>;
  mx(name: string): Promise<Array<{ exchange: string; priority: number }>>;
  /** Whether the name has an address (A or AAAA). */
  exists(name: string): Promise<boolean>;
}

interface Preset {
  provider: string;
  route?: MailDiscovery['route'];
  imap: DiscoveredServer | null;
  smtp: DiscoveredServer | null;
  auth: MailDiscovery['auth'];
  /** Connect this provider instead, where the connect service can. */
  instead?: 'gmail' | 'microsoft';
}

const APP_PASSWORD = (helpUrl: string | null, ...steps: string[]): MailDiscovery['auth'] => ({ kind: 'app_password', helpUrl, steps });

const GMAIL: Preset = {
  provider: 'Gmail',
  imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
  smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
  auth: APP_PASSWORD('https://support.google.com/accounts/answer/185833', 'Turn on 2-Step Verification for the Google account.', 'Make an app password, and paste it here.'),
  instead: 'gmail',
};

const MICROSOFT: Preset = {
  provider: 'Microsoft',
  route: 'use_oauth',
  imap: null,
  smtp: null,
  auth: { kind: 'password', helpUrl: null, steps: ['Microsoft mailboxes no longer take passwords over IMAP: they connect only with Microsoft’s own sign-in.'] },
  instead: 'microsoft',
};

const ICLOUD: Preset = {
  provider: 'iCloud Mail',
  imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' },
  smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
  auth: APP_PASSWORD('https://support.apple.com/en-us/102654', 'Make an app-specific password for the Apple Account, and paste it here.'),
};

const FASTMAIL: Preset = {
  provider: 'Fastmail',
  imap: { host: 'imap.fastmail.com', port: 993, security: 'tls' },
  smtp: { host: 'smtp.fastmail.com', port: 465, security: 'tls' },
  auth: APP_PASSWORD('https://www.fastmail.help/hc/en-us/articles/360058752854', 'Make an app password with IMAP and SMTP access, and paste it here.'),
};

const ZOHO: Preset = {
  provider: 'Zoho Mail',
  imap: { host: 'imap.zoho.com', port: 993, security: 'tls' },
  smtp: { host: 'smtp.zoho.com', port: 465, security: 'tls' },
  auth: APP_PASSWORD(null, 'Turn on IMAP access in Zoho Mail’s settings.', 'Make an app-specific password, and paste it here.'),
};

const PROTON: Preset = {
  provider: 'Proton Mail',
  route: 'unsupported',
  imap: null,
  smtp: null,
  auth: { kind: 'password', helpUrl: null, steps: ['Proton Mail has no IMAP server of its own: it needs Proton Mail Bridge on a computer, which this server can’t reach.'] },
};

/** Mailbox domains Otterflo knows. */
const BY_DOMAIN: Record<string, Preset> = {
  'gmail.com': GMAIL,
  'googlemail.com': GMAIL,
  'outlook.com': MICROSOFT,
  'hotmail.com': MICROSOFT,
  'live.com': MICROSOFT,
  'msn.com': MICROSOFT,
  'icloud.com': ICLOUD,
  'me.com': ICLOUD,
  'mac.com': ICLOUD,
  'yahoo.com': {
    provider: 'Yahoo Mail',
    imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    auth: APP_PASSWORD('https://help.yahoo.com/kb/SLN15241.html', 'Make an app password in Yahoo’s account security settings, and paste it here.'),
  },
  'aol.com': {
    provider: 'AOL Mail',
    imap: { host: 'imap.aol.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.aol.com', port: 465, security: 'tls' },
    auth: APP_PASSWORD(null, 'Make an app password in AOL’s account security settings, and paste it here.'),
  },
  'fastmail.com': FASTMAIL,
  'fastmail.fm': FASTMAIL,
  'zoho.com': ZOHO,
  'zohomail.com': ZOHO,
  'gmx.com': {
    provider: 'GMX',
    imap: { host: 'imap.gmx.com', port: 993, security: 'tls' },
    smtp: { host: 'mail.gmx.com', port: 587, security: 'starttls' },
    auth: { kind: 'password', helpUrl: null, steps: ['Turn on IMAP access in GMX’s settings first.'] },
  },
  'proton.me': PROTON,
  'protonmail.com': PROTON,
  'pm.me': PROTON,
};

/** Who hosts a domain's mail, by its MX hosts' names: Google Workspace, Microsoft 365… */
const BY_MX: Array<{ suffix: string; preset: Preset }> = [
  { suffix: '.google.com', preset: { ...GMAIL, provider: 'Google Workspace' } },
  { suffix: '.googlemail.com', preset: { ...GMAIL, provider: 'Google Workspace' } },
  { suffix: '.outlook.com', preset: { ...MICROSOFT, provider: 'Microsoft 365' } },
  { suffix: '.messagingengine.com', preset: FASTMAIL },
  { suffix: '.zoho.com', preset: ZOHO },
  { suffix: '.zoho.eu', preset: { ...ZOHO, imap: { host: 'imap.zoho.eu', port: 993, security: 'tls' }, smtp: { host: 'smtp.zoho.eu', port: 465, security: 'tls' } } },
  { suffix: '.mail.icloud.com', preset: ICLOUD },
  { suffix: '.protonmail.ch', preset: PROTON },
];

const NOTHING = (route: MailDiscovery['route'] = 'unsupported'): MailDiscovery => ({
  route,
  provider: null,
  useProvider: null,
  source: null,
  imap: null,
  smtp: null,
  auth: { kind: 'password', helpUrl: null, steps: [] },
});

/** The mailbox's domain, lowercased; null for something that isn't an address. */
export function mailDomain(email: string): string | null {
  const match = /^[^\s@]{1,64}@([a-z0-9.-]{1,253})$/i.exec(email.trim());
  const domain = match?.[1]?.toLowerCase().replace(/\.$/, '') ?? null;
  return domain && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : null;
}

const fromPreset = (preset: Preset, source: MailDiscovery['source'], connectable: ReadonlySet<string>): MailDiscovery => {
  // A provider's own sign-in is offered only where the connect service has it (Microsoft's is the only way in at all).
  const instead = preset.instead && connectable.has(preset.instead) ? preset.instead : null;
  return {
    route: preset.route ?? 'imap',
    provider: preset.provider,
    useProvider: instead,
    source,
    imap: preset.imap,
    smtp: preset.smtp,
    auth: preset.auth,
  };
};

/** The best record of an SRV answer: the lowest priority, then the highest weight. RFC 6186's "." means none. */
function best(records: Array<{ name: string; port: number; priority: number; weight: number }>): { name: string; port: number } | null {
  const usable = records.filter((record) => record.name && record.name !== '.' && record.port > 0);
  usable.sort((a, b) => a.priority - b.priority || b.weight - a.weight);
  return usable[0] ? { name: usable[0].name.replace(/\.$/, '').toLowerCase(), port: usable[0].port } : null;
}

const quietly = async <T>(read: () => Promise<T>, empty: T): Promise<T> => {
  try {
    return await read();
  } catch {
    return empty;
  }
};

/**
 * Where a mailbox's servers are. `connectable` names the providers the connect service connects
 * here by sign-in, so a Gmail address is offered Gmail's own sign-in only where it works.
 */
export async function lookUpMailSettings(email: string, resolver: MailResolver, connectable: ReadonlySet<string> = new Set()): Promise<MailDiscovery> {
  const domain = mailDomain(email);
  if (!domain) return NOTHING();
  const known = BY_DOMAIN[domain];
  if (known) return fromPreset(known, 'preset', connectable);

  // RFC 6186: _imaps (TLS) before _imap (STARTTLS); _submissions (TLS) before _submission (STARTTLS).
  const [imaps, imap, submissions, submission] = await Promise.all([
    quietly(() => resolver.srv(`_imaps._tcp.${domain}`), []),
    quietly(() => resolver.srv(`_imap._tcp.${domain}`), []),
    quietly(() => resolver.srv(`_submissions._tcp.${domain}`), []),
    quietly(() => resolver.srv(`_submission._tcp.${domain}`), []),
  ]);
  const incoming = best(imaps) ? { ...best(imaps)!, security: 'tls' as const } : best(imap) ? { ...best(imap)!, security: 'starttls' as const } : null;
  if (incoming) {
    const outgoing = best(submissions) ? { ...best(submissions)!, security: 'tls' as const } : best(submission) ? { ...best(submission)!, security: 'starttls' as const } : null;
    return {
      route: 'imap',
      provider: null,
      useProvider: null,
      source: 'srv',
      imap: { host: incoming.name, port: incoming.port, security: incoming.security },
      smtp: outgoing ? { host: outgoing.name, port: outgoing.port, security: outgoing.security } : null,
      auth: { kind: 'password', helpUrl: null, steps: [] },
    };
  }

  const exchanges = (await quietly(() => resolver.mx(domain), [])).map((record) => record.exchange.replace(/\.$/, '').toLowerCase());
  for (const exchange of exchanges) {
    const hosted = BY_MX.find((entry) => `.${exchange}`.endsWith(entry.suffix));
    if (hosted) return fromPreset(hosted.preset, 'mx', connectable);
  }

  // A guess, only for names that exist: Test says whether it's right.
  for (const host of [`imap.${domain}`, `mail.${domain}`]) {
    if (!(await quietly(() => resolver.exists(host), false))) continue;
    const sending = host.startsWith('imap.') ? `smtp.${domain}` : host;
    return {
      route: 'imap',
      provider: null,
      useProvider: null,
      source: 'guess',
      imap: { host, port: 993, security: 'tls' },
      smtp: { host: sending, port: 465, security: 'tls' },
      auth: { kind: 'password', helpUrl: null, steps: [] },
    };
  }
  return NOTHING();
}
