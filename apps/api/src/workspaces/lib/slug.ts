import { randomBytes } from 'node:crypto';
import { readableSlug } from '../../common/lib/app-links.js';

/** 1–48 lowercase letters, digits and dashes, starting and ending with a letter or digit. */
export const SLUG_PATTERN = '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$';
export const SLUG_REGEX = new RegExp(SLUG_PATTERN);

export const SLUG_RULES_MESSAGE = 'slug must be 1–48 lowercase letters, digits and dashes, starting and ending with a letter or digit';

/**
 * Slugs nobody can take (contracts/product-api.md, "Workspace addresses"): the app's own names and
 * the public pages' domains to come. `check` is the address check's own path
 * (`GET /v1/workspace-addresses/check`), which a workspace called "check" couldn't be resolved past.
 * Workspaces that had one before keep it.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'app',
  'apps',
  'assets',
  'auth',
  'billing',
  'blog',
  'check',
  'docs',
  'help',
  'invite',
  'login',
  'mail',
  'new',
  'otterflo',
  'settings',
  'signin',
  'signup',
  'static',
  'status',
  'support',
  'w',
  'www',
  'workspaces',
]);

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

/** Why a slug can't be any workspace's address on its own terms: `invalid`, `reserved`, or null. */
export type SlugRuleProblem = 'invalid' | 'reserved';

export function slugRuleProblem(slug: string): SlugRuleProblem | null {
  if (!SLUG_REGEX.test(slug)) return 'invalid';
  if (isReservedSlug(slug)) return 'reserved';
  return null;
}

/** Why a workspace can't take a slug, given who holds it (now or before), or null when it can. */
export type SlugProblem = SlugRuleProblem | 'taken';

/**
 * The rules for a workspace taking `slug`: `holder` is the workspace that has or had it (null for
 * none), `own` the workspace taking it (null for a new one). A workspace's own slugs, now or
 * before, are always its to take, reserved or not.
 */
export function slugProblem(slug: string, holder: string | null, own: string | null = null): SlugProblem | null {
  if (!SLUG_REGEX.test(slug)) return 'invalid';
  if (own && holder && holder.toLowerCase() === own.toLowerCase()) return null;
  if (isReservedSlug(slug)) return 'reserved';
  if (holder) return 'taken';
  return null;
}

/** "Café Northwind!" → "cafe-northwind"; reserved and taken slugs are skipped by the caller. */
export function slugify(name: string): string {
  const slug = readableSlug(name).slice(0, 40).replace(/-+$/, '');
  return slug || 'workspace';
}

/** "northwind" → "northwind-k3x9". */
export function withSuffix(slug: string): string {
  const suffix = randomBytes(4).toString('hex').slice(0, 4);
  return `${slug.slice(0, 43).replace(/-+$/, '')}-${suffix}`;
}
