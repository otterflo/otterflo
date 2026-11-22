/**
 * The rules of the "Create your workspace" form (W02): the slug the API will make from the
 * name, slugs people type, and the invite list.
 */

/** 1–48 lowercase letters, digits and dashes, starting and ending with a letter or digit (the API's rule). */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

/** The slug the API makes from a name when none is given: "Café Northwind!" → "cafe-northwind". */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "workspace";
}

export function slugProblem(slug: string): string | null {
  if (!slug) return "Enter a slug.";
  if (slug.length > 48) return "Keep it to 48 characters.";
  if (!SLUG_PATTERN.test(slug)) return "Use lowercase letters, digits and dashes, not at the start or end.";
  return null;
}

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function isEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}

/**
 * Adds typed or pasted addresses to the invite list: split on commas, semicolons, spaces and
 * line breaks; lower-cased; no repeats. Returns the new list and what wasn't an address.
 */
export function addEmails(list: readonly string[], input: string): { emails: string[]; rejected: string[] } {
  const emails = [...list];
  const rejected: string[] = [];
  for (const part of input.split(/[\s,;]+/)) {
    const value = part.trim().replace(/^<|>$/g, "").toLowerCase();
    if (!value) continue;
    if (!isEmail(value)) rejected.push(part.trim());
    else if (!emails.includes(value)) emails.push(value);
  }
  return { emails, rejected };
}
