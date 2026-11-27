/**
 * Email and website rules of the sign-up (W54, W63): whether an address is a work address, the
 * domain the lookup reads, and the website a person with a personal address types instead.
 */

/** Free mail providers: an address there says nothing about the company (W63). */
const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.de",
  "web.de",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "fastmail.com",
  "hey.com",
  "tutanota.com",
  "qq.com",
  "163.com",
]);

const EMAIL = /^[^\s@,;<>]+@([^\s@,;<>]+\.[^\s@,;<>]+)$/;

/** The domain of an address, lower case, or null when it isn't one. */
export function emailDomain(email: string): string | null {
  const match = EMAIL.exec(email.trim());
  return match ? match[1]!.toLowerCase().replace(/\.$/, "") : null;
}

export function isPersonalDomain(domain: string): boolean {
  return PERSONAL_DOMAINS.has(domain.toLowerCase());
}

export type AddressKind = "work" | "personal" | "invalid";

/** "Work domain" or "Personal address", the chip in the email field. */
export function addressKind(email: string): AddressKind {
  const domain = emailDomain(email);
  if (!domain) return "invalid";
  return isPersonalDomain(domain) ? "personal" : "work";
}

/**
 * The domain of a website someone types: `https://www.acme.example/about` → `acme.example`.
 * Null when it isn't a website, or when it is a free mail provider's.
 */
export function websiteDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  value = value.replace(/^www\./, "");
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return null;
  if (isPersonalDomain(value)) return null;
  return value;
}

/** Why a typed website can't be read, or null. */
export function websiteProblem(input: string): string | null {
  if (!input.trim()) return "Type your company's website, such as acme.example.";
  const bare = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");
  if (isPersonalDomain(bare)) return `${bare} is a mail provider. Use your company's own site.`;
  if (!websiteDomain(input)) return "That doesn't look like a website. Try acme.example.";
  return null;
}

/** A six-digit code typed or pasted into the boxes: digits only, at most six. */
export function codeDigits(input: string): string {
  return input.replace(/\D/g, "").slice(0, 6);
}
