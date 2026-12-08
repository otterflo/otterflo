// Sign in with Microsoft (contracts/product-api.md, "Auth"): Better Auth's `microsoft` provider,
// with Otterflo's rules on top. Framework-free, so Better Auth's config and the tests can use it.
//
// Microsoft's `email` claim is whatever the person's directory says. A tenant admin can set any
// address on a user they made, so an email that matches an Otterflo account proves nothing by
// itself (the "nOAuth" pattern). So:
// - Microsoft is never a trusted provider for account linking (auth.options.ts).
// - Its email counts as verified only when it is proven (`microsoftEmailProven`), or when a
//   person signed in to Otterflo, whose own address is verified, connects Microsoft from
//   Settings (the session is the proof).
// - The account is keyed on the tenant and the user's object id (`tid:oid`), never the email.
// - A new account with an unproven email is made unverified and gets no session until the
//   address is proven with an email code, which drops every sign-in method the account had
//   before (Better Auth's email-code sign-in does that).
import type { BetterAuthPlugin } from 'better-auth';
import { getOAuthState } from 'better-auth/api';
import type { Pool } from 'pg';
import type { Env } from '../../config/lib/env.js';

/** Microsoft's own tenant for personal accounts (Outlook.com, Hotmail, Live): the `tid` of every one. */
export const MICROSOFT_CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

/** Only what signing in needs: who the person is, their name and email. No mail, files or offline access. */
export const MICROSOFT_SCOPES = ['openid', 'profile', 'email', 'User.Read'] as const;

/** The tenant when MICROSOFT_TENANT_ID is unset: work, school and personal accounts. */
export const MICROSOFT_DEFAULT_TENANT = 'common';

/** Better Auth's provider id, in `accounts.provider_id` and `/callback/microsoft`. */
export const MICROSOFT_PROVIDER_ID = 'microsoft';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The ID token's claims Otterflo reads. Every one may be missing. */
export interface MicrosoftClaims {
  oid?: unknown;
  tid?: unknown;
  email?: unknown;
  /** Optional claim: the email's domain is verified by the tenant, or the account is personal. */
  xms_edov?: unknown;
  /** Optional claim: the user's primary authoritative email (a string or a list). */
  verified_primary_email?: unknown;
}

/** The account's key: `<tid>:<oid>`, both GUIDs, lowercased. Throws when either is missing. */
export function microsoftAccountKey(claims: MicrosoftClaims): string {
  const { tid, oid } = claims;
  if (typeof tid !== 'string' || !GUID.test(tid) || typeof oid !== 'string' || !GUID.test(oid)) {
    throw new Error('A Microsoft sign-in needs the tid and oid claims.');
  }
  return `${tid.toLowerCase()}:${oid.toLowerCase()}`;
}

/** True only for `true` or `"true"` (Microsoft sends booleans, some tenants strings). */
function claimIsTrue(value: unknown): boolean {
  return value === true || (typeof value === 'string' && value.toLowerCase() === 'true');
}

/**
 * Whether Microsoft proved the address in `email`: the ID token's `xms_edov` is true, or the
 * account is a personal one (the consumer tenant) and `email` is its verified primary address.
 * Anything else, `email_verified` included, proves nothing: a tenant admin can set those.
 */
export function microsoftEmailProven(claims: MicrosoftClaims): boolean {
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!email) return false;
  if (claimIsTrue(claims.xms_edov)) return true;
  if (typeof claims.tid !== 'string' || claims.tid.toLowerCase() !== MICROSOFT_CONSUMER_TENANT) return false;
  const primary = claims.verified_primary_email;
  const addresses = Array.isArray(primary) ? primary : [primary];
  return addresses.some((address) => typeof address === 'string' && address.trim().toLowerCase() === email);
}

/**
 * Connecting Microsoft from Settings: the person is signed in (Better Auth checks the session is
 * still live), Microsoft's email is the account's own, and that address is verified. Then the
 * session is the proof, whatever Microsoft says about the email.
 */
async function linkingFromOwnVerifiedSession(pool: Pool, email: unknown): Promise<boolean> {
  const state = await getOAuthState().catch(() => null);
  const link = state?.link;
  if (!link?.userId || typeof email !== 'string' || link.email.toLowerCase() !== email.trim().toLowerCase()) return false;
  const { rows } = await pool.query<{ email_verified: boolean }>(`SELECT "email_verified" FROM "users" WHERE "id" = $1`, [link.userId]);
  return rows[0]?.email_verified === true;
}

/** Whether this server offers Microsoft sign-in. */
export function microsoftEnabled(env: Pick<Env, 'MICROSOFT_CLIENT_ID' | 'MICROSOFT_CLIENT_SECRET'>): boolean {
  return !!(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET);
}

/** Better Auth's `socialProviders.microsoft`, or undefined when the server doesn't offer it. */
export function microsoftProvider(env: Pick<Env, 'MICROSOFT_CLIENT_ID' | 'MICROSOFT_CLIENT_SECRET' | 'MICROSOFT_TENANT_ID'>, pool: Pool) {
  if (!microsoftEnabled(env)) return undefined;
  return {
    clientId: env.MICROSOFT_CLIENT_ID!,
    clientSecret: env.MICROSOFT_CLIENT_SECRET!,
    tenantId: env.MICROSOFT_TENANT_ID || MICROSOFT_DEFAULT_TENANT,
    prompt: 'select_account' as const,
    disableDefaultScope: true,
    scope: [...MICROSOFT_SCOPES],
    // Graph's photo comes as a data: URL, which pictures may not be (user-fields.ts): never fetched.
    disableProfilePhoto: true,
    // No session for an account whose address isn't verified: an unproven email signs in only
    // after an email code proves it.
    requireEmailVerification: true,
    mapProfileToUser: async (claims: MicrosoftClaims) => ({
      emailVerified: microsoftEmailProven(claims) || (await linkingFromOwnVerifiedSession(pool, claims.email)),
    }),
  };
}

/**
 * Keys Microsoft accounts on `tid:oid` (Better Auth's provider keys on `oid` alone). A plugin,
 * since the provider takes no option for it: it swaps in the provider's account subject.
 */
export function microsoftAccountKeys(): BetterAuthPlugin {
  return {
    id: 'otterflo-microsoft-account-keys',
    init(ctx) {
      return {
        context: {
          socialProviders: ctx.socialProviders.map((provider) =>
            provider.id === MICROSOFT_PROVIDER_ID
              ? { ...provider, accountSubject: ({ profile }: { profile: object }) => microsoftAccountKey(profile as MicrosoftClaims) }
              : provider,
          ),
        },
      };
    },
  };
}

/** Whether a person's address is unverified and they have a Microsoft sign-in: one made with an unproven email. */
export async function hasUnprovenMicrosoft(pool: Pool, userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ found: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM "accounts" a JOIN "users" u ON u."id" = a."user_id"
        WHERE a."user_id" = $1 AND a."provider_id" = $2 AND NOT u."email_verified"
     ) AS "found"`,
    [userId, MICROSOFT_PROVIDER_ID],
  );
  return rows[0]?.found === true;
}
