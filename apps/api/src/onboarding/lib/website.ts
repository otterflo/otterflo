// What a person types as their company's website, made into the homepage to read
// (contracts/onboarding.md, "Company lookup"). Framework-free.
import { isIP } from 'node:net';

export class WebsiteError extends Error {}

export interface Website {
  /** The homepage to read: `https://acme.example/`. */
  url: string;
  /** The host as typed (lower case): `www.acme.example`. */
  host: string;
  /** The host without `www.`: the cache key and the company's domain. */
  domain: string;
}

/** Names that never point at a public site. */
const PRIVATE_SUFFIXES = ['.local', '.localhost', '.internal', '.localdomain', '.home.arpa', '.lan', '.intranet', '.corp'];

/**
 * Checks a host name before anything is fetched: a name with a dot, made of letters, digits and
 * hyphens, that isn't an IP address, `localhost` or a private suffix. The fetcher checks again,
 * on the addresses it resolves to.
 */
export function checkHost(host: string): string | null {
  const lower = host.toLowerCase().replace(/\.$/, '');
  if (!lower) return 'Type the address of a website, such as acme.example.';
  if (isIP(lower.replace(/^\[|\]$/g, ''))) return 'Type the website’s name, not an IP address.';
  if (lower.length > 253) return 'That website’s name is too long.';
  if (lower === 'localhost' || PRIVATE_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return `${lower} is not a public website.`;
  }
  const labels = lower.split('.');
  if (labels.length < 2) return `${lower} is not a public website. Type a name such as acme.example.`;
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return `${lower} is not a website’s name.`;
  }
  if (/^\d+$/.test(labels.at(-1)!)) return 'Type the website’s name, not an IP address.';
  return null;
}

/** The domain of a host: without a leading `www.`. */
export const domainOfHost = (host: string) => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/**
 * `acme.example`, `https://www.acme.example/pricing` and `http://acme.example` all read the site's
 * homepage over https. Refuses what can't be a public site: other schemes, ports other than 80
 * and 443, user names and passwords, IP addresses and private names.
 */
export function normalizeWebsite(input: string): Website {
  const text = input.trim();
  if (!text) throw new WebsiteError('Type the address of a website, such as acme.example.');
  if (text.length > 2048) throw new WebsiteError('That address is too long.');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new WebsiteError(`${text} is not a website address.`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new WebsiteError('Type a website address (http or https).');
  if (parsed.username || parsed.password) throw new WebsiteError('A website address can’t hold a user name or password.');
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') throw new WebsiteError('Websites are read on the usual ports only (80 and 443).');
  const problem = checkHost(parsed.hostname);
  if (problem) throw new WebsiteError(problem);
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  return { url: `https://${host}/`, host, domain: domainOfHost(host) };
}

/** The homepage of an email domain. */
export function websiteOfDomain(domain: string): Website {
  return normalizeWebsite(domain);
}
