import { randomBytes } from 'node:crypto';

/** 1–48 lowercase letters, digits and dashes, starting and ending with a letter or digit. */
export const SLUG_PATTERN = '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$';
export const SLUG_REGEX = new RegExp(SLUG_PATTERN);

/** "Café Northwind!" → "cafe-northwind". */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'workspace';
}

/** "northwind" → "northwind-k3x9". */
export function withSuffix(slug: string): string {
  const suffix = randomBytes(4).toString('hex').slice(0, 4);
  return `${slug.slice(0, 43)}-${suffix}`;
}
