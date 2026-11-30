// Who may sign up (contracts/product-api.md, "Sign-ups"): anyone (`SIGNUP_MODE=open`, the default),
// or in `invite` mode only addresses on the allowlist, people with a pending workspace invitation,
// and the first person on an empty server. People who have an account always sign in. Framework-free.
import type { Pool } from 'pg';

export const SIGNUP_MODES = ['open', 'invite'] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

/** Better Auth's error code for a refused sign-up; the web app shows the invite-only page for it. */
export const INVITE_ONLY_CODE = 'SIGNUP_INVITE_ONLY';

/** How often each API instance reads the kept list again, so a change on another instance reaches it. */
export const ALLOWLIST_REFRESH_MS = 15_000;

export interface SignupGateSettings {
  mode: SignupMode;
  /** SIGNUP_ALLOWED_EMAILS and SIGNUP_ALLOWED_DOMAINS. */
  emails: readonly string[];
  domains: readonly string[];
  /** SERVER_ADMIN_EMAILS: they may always sign up, and while it is set nobody signs up first by default. */
  serverAdmins: readonly string[];
  waitlistUrl?: string | null;
}

/** What a check needs from the database: Better Auth's adapter inside its transaction, or the pool outside one. */
export interface SignupLookups {
  /** A pending, unexpired workspace invitation to this (lower-case) address. */
  invited(email: string): Promise<boolean>;
  /** Any account at all: the first person on an empty server may sign up when no server admin is named. */
  anyUser(): Promise<boolean>;
}

export type AllowedKind = 'email' | 'domain';

const EMAIL = /^[^\s@]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** An allowlist entry as typed: an email address, or a domain (`acme.example`, `@acme.example`). Null when it is neither. */
export function allowedEntry(typed: string): { kind: AllowedKind; value: string } | null {
  const value = typed.trim().toLowerCase();
  if (value.length > 254) return null;
  if (value.startsWith('@')) return DOMAIN.test(value.slice(1)) ? { kind: 'domain', value: value.slice(1) } : null;
  if (value.includes('@')) return EMAIL.test(value) ? { kind: 'email', value } : null;
  return DOMAIN.test(value) ? { kind: 'domain', value } : null;
}

function domainOf(email: string): string | null {
  const at = email.lastIndexOf('@');
  return at > 0 ? email.slice(at + 1) : null;
}

/** The waitlist's address as people read it: `otterflo.com/waitlist`. */
function readable(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

/** What a refused person reads. */
export function inviteOnlyMessage(waitlistUrl?: string | null): string {
  return waitlistUrl
    ? `Otterflo is invite-only for now. Join the waitlist at ${readable(waitlistUrl)}.`
    : 'Signing up here needs an invitation. Ask someone who uses this server to invite you.';
}

/** Lookups outside Better Auth's transactions, with any query function (the pool's, TypeORM's). */
export interface StartLookups extends SignupLookups {
  /** An account with this (lower-case) address already: it signs in, never up. */
  hasAccount(email: string): Promise<boolean>;
}

export function sqlLookups(query: (sql: string, params?: unknown[]) => Promise<unknown[]>): StartLookups {
  return {
    invited: async (email) =>
      (await query(`SELECT 1 FROM "workspace_invitations" WHERE lower("email") = $1 AND "status" = 'pending' AND "expires_at" > now() LIMIT 1`, [email])).length > 0,
    anyUser: async () => (await query(`SELECT 1 FROM "users" LIMIT 1`)).length > 0,
    hasAccount: async (email) => (await query(`SELECT 1 FROM "users" WHERE lower("email") = $1 LIMIT 1`, [email])).length > 0,
  };
}

/** The pool's lookups. */
export function poolLookups(pool: Pool): StartLookups {
  return sqlLookups(async (sql, params) => (await pool.query(sql, params)).rows);
}

/**
 * The gate. The settings' lists are fixed; the list server admins keep (`signup_allowlist`) is read
 * into memory at start, every ALLOWLIST_REFRESH_MS and after each change here, so a check reads no
 * table of its own inside Better Auth's transactions. In `open` mode it reads nothing.
 */
export class SignupGate {
  private kept: { emails: Set<string>; domains: Set<string> } = { emails: new Set(), domains: new Set() };
  private readonly emails: Set<string>;
  private readonly domains: Set<string>;
  private readonly admins: Set<string>;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    readonly settings: SignupGateSettings,
    private readonly pool: Pool,
    private readonly log: (message: string) => void = () => undefined,
  ) {
    this.emails = new Set(settings.emails.map((email) => email.trim().toLowerCase()));
    this.domains = new Set(settings.domains.map((domain) => domain.trim().toLowerCase().replace(/^@/, '')));
    this.admins = new Set(settings.serverAdmins.map((email) => email.trim().toLowerCase()));
  }

  get mode(): SignupMode {
    return this.settings.mode;
  }

  get message(): string {
    return inviteOnlyMessage(this.settings.waitlistUrl);
  }

  /** Reads the kept list now. A failed read keeps the last one: a gate that can't read stays as closed as it was. */
  async refresh(): Promise<void> {
    if (this.mode === 'open') return;
    try {
      const { rows } = await this.pool.query<{ kind: AllowedKind; value: string }>(`SELECT "kind", "value" FROM "signup_allowlist"`);
      this.kept = {
        emails: new Set(rows.filter((row) => row.kind === 'email').map((row) => row.value)),
        domains: new Set(rows.filter((row) => row.kind === 'domain').map((row) => row.value)),
      };
    } catch (error) {
      this.log(`Sign-ups: the allowlist could not be read (${error instanceof Error ? error.message : String(error)}); the last one read stays.`);
    }
  }

  /** Reads the list at start and then every ALLOWLIST_REFRESH_MS, in `invite` mode. */
  async start(): Promise<void> {
    if (this.mode === 'open' || this.timer) return;
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), ALLOWLIST_REFRESH_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** On a list: the settings', the server admins, or the kept one. No database call. */
  listed(email: string): boolean {
    const address = email.trim().toLowerCase();
    const domain = domainOf(address);
    return (
      this.emails.has(address) ||
      this.admins.has(address) ||
      this.kept.emails.has(address) ||
      (domain !== null && (this.domains.has(domain) || this.kept.domains.has(domain)))
    );
  }

  /**
   * May this address start: get a sign-in code, sign up with a password, have its company looked up?
   * One it may make an account for, or one with an account already, which signs in.
   */
  async mayStart(email: string, lookups: StartLookups): Promise<boolean> {
    if (this.mode === 'open') return true;
    const address = email.trim().toLowerCase();
    return (await this.allows(address, lookups)) || (await lookups.hasAccount(address));
  }

  /** May this address make an account? */
  async allows(email: string, lookups: SignupLookups): Promise<boolean> {
    if (this.mode === 'open') return true;
    const address = email.trim().toLowerCase();
    if (this.listed(address)) return true;
    if (await lookups.invited(address)) return true;
    // A new server in invite mode: its first person, who makes the first workspace and becomes its server admin.
    return this.admins.size === 0 && !(await lookups.anyUser());
  }
}
