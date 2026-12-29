// What a company's pages say about it: its name, a one-line description, its logo candidates, its
// colors and its About page (contracts/onboarding.md, "Findings"). Framework-free.
import { normalizeHex } from './colors.js';
import { type PageScan, resolveUrl } from './html.js';
import { COMPANY_LINK_KINDS, type CompanyLink, type CompanyLinkKind, type FindingSource, type LogoCandidate } from './onboarding-types.js';

const page = (scan: PageScan, signal: string): FindingSource => ({ kind: 'page', url: scan.url, signal });

/** A JSON-LD record whose type is an organization of some kind. */
function organizationOf(scan: PageScan): Record<string, unknown> | null {
  for (const record of scan.jsonLd) {
    const type = record['@type'];
    const types = (Array.isArray(type) ? type : [type]).filter((item): item is string => typeof item === 'string');
    if (types.some((item) => /organization|corporation|localbusiness|store|clinic|ngo|school|service/i.test(item))) return record;
  }
  return null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim() : null);

/** Words that end many company names and aren't part of the short name. */
const SUFFIXES = /\s*,?\s+(inc\.?|incorporated|llc|l\.l\.c\.|ltd\.?|limited|gmbh|ag|s\.?a\.?|b\.?v\.?|plc|co\.?|corp\.?|corporation|company|group|holdings|software|labs|technologies|technology|tech|systems|solutions|hq|app|io|ai|health|studio|agency)$/i;

/** The part of a title that names the company: "Acme Software · Clinic booking" is "Acme Software". */
function nameFromTitle(title: string, domainLabel: string): string | null {
  const parts = title
    .split(/\s+[|·•—–:-]\s+|\s+[|·•]\s*/)
    .map((part) => part.trim())
    .filter((part) => part && part.length <= 60);
  if (!parts.length) return null;
  const label = domainLabel.toLowerCase().replace(/[^a-z0-9]/g, '');
  const matching = parts.find((part) => part.toLowerCase().replace(/[^a-z0-9]/g, '').includes(label));
  return matching ?? (parts.length > 1 ? null : parts[0]!);
}

/** "Acme Software" as "Acme"; a name of one word stays as it is. */
export function shortNameOf(name: string, domainLabel: string): string {
  const label = domainLabel.toLowerCase().replace(/[^a-z0-9]/g, '');
  const words = name.split(/\s+/);
  // The words that spell the domain's name, when the name starts with them.
  for (let count = 1; count < words.length; count++) {
    const joined = words.slice(0, count).join('').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (joined === label) return words.slice(0, count).join(' ');
  }
  let short = name;
  for (let i = 0; i < 3 && SUFFIXES.test(short); i++) short = short.replace(SUFFIXES, '');
  return short.trim() || name;
}

/** `acme` from `acme.example`, `northgate-dental` from `northgate-dental.co.uk`. */
export function domainLabel(domain: string): string {
  const labels = domain.split('.');
  const second = labels.at(-2) ?? labels[0]!;
  // Two-letter country domains under a short second level: co.uk, com.au.
  if (labels.length >= 3 && second.length <= 3 && labels.at(-1)!.length === 2) return labels.at(-3)!;
  return second;
}

const capitalize = (label: string) => label.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');

/** The company's name and a short name for the workspace. */
export function findName(pages: PageScan[], domain: string, manifestName: string | null, manifestUrl: string | null): { value: string; short: string; source: FindingSource } {
  const label = domainLabel(domain);
  const home = pages[0];
  const found = (value: string | null, source: FindingSource) => (value ? { value: value.slice(0, 100), source } : null);
  const named =
    (home && found(text(home.meta.get('og:site_name')), page(home, 'og:site_name'))) ||
    (home && found(text(organizationOf(home)?.name), page(home, 'json-ld Organization.name'))) ||
    (home && found(text(home.meta.get('application-name')), page(home, 'meta application-name'))) ||
    (manifestName && manifestUrl ? found(manifestName, { kind: 'page', url: manifestUrl, signal: 'manifest name' }) : null) ||
    (home && home.title ? found(nameFromTitle(home.title, label), page(home, 'title')) : null) ||
    { value: capitalize(label), source: { kind: 'domain', signal: domain } as FindingSource };
  return { ...named, short: shortNameOf(named.value, label).slice(0, 64) };
}

/** One line: the first sentence, at most 200 characters. */
export function oneLine(value: string): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  const sentence = /^(.{20,200}?[.!?])(\s|$)/.exec(flat)?.[1];
  if (sentence) return sentence;
  if (flat.length <= 200) return flat;
  const cut = flat.slice(0, 199);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 120))}…`;
}

/** A one-line description of what the company does. */
export function findDescription(pages: PageScan[]): { value: string; source: FindingSource } | null {
  const [home, about] = pages;
  const candidates: Array<[string | null | undefined, PageScan | undefined, string]> = [
    [home?.meta.get('description'), home, 'meta description'],
    [home?.meta.get('og:description'), home, 'og:description'],
    [home ? text(organizationOf(home)?.description) : null, home, 'json-ld description'],
    [about?.meta.get('description'), about, 'meta description'],
    [about?.firstParagraph, about, 'first paragraph'],
    [home?.firstParagraph, home, 'first paragraph'],
  ];
  for (const [value, scan, signal] of candidates) {
    const line = value && scan ? oneLine(value) : '';
    if (line.length >= 12) return { value: line, source: page(scan!, signal) };
  }
  return null;
}

/** The largest size in a `sizes` attribute (`180x180`, `16x16 32x32`), or null. */
function largest(sizes: string | null | undefined): number | null {
  if (!sizes) return null;
  const all = [...sizes.matchAll(/(\d+)x(\d+)/gi)].map((match) => Math.min(Number(match[1]), Number(match[2])));
  return all.length ? Math.max(...all) : null;
}

const LOGO_WORDS = /logo|brand|wordmark|logotype/i;
const IMAGE_FILE = /\.(png|svg|webp|jpe?g|gif|ico)(\?|#|$)/i;

export interface ManifestFacts {
  url: string;
  name: string | null;
  shortName: string | null;
  themeColor: string | null;
  backgroundColor: string | null;
  icons: Array<{ url: string; size: number | null }>;
}

/** A web manifest's name, colors and icons. */
export function parseManifest(body: Buffer, url: string): ManifestFacts | null {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  const icons = Array.isArray(json.icons) ? json.icons : [];
  return {
    url,
    name: text(json.name),
    shortName: text(json.short_name),
    themeColor: typeof json.theme_color === 'string' ? normalizeHex(json.theme_color) : null,
    backgroundColor: typeof json.background_color === 'string' ? normalizeHex(json.background_color) : null,
    icons: icons
      .slice(0, 30)
      .map((icon) => icon as Record<string, unknown>)
      .map((icon) => ({ url: typeof icon.src === 'string' ? resolveUrl(icon.src, url) : null, size: largest(typeof icon.sizes === 'string' ? icon.sizes : null) }))
      .filter((icon): icon is { url: string; size: number | null } => !!icon.url)
      .sort((a, b) => (b.size ?? 0) - (a.size ?? 0)),
  };
}

/** The manifest a page links, or null. */
export function manifestLink(scan: PageScan): string | null {
  return scan.links.find((link) => link.rel.includes('manifest'))?.href ?? null;
}

/**
 * Logo candidates, best first: apple-touch-icon, the manifest's icons (largest first), a header
 * image named like a logo, JSON-LD `Organization.logo`, og:image, then a PNG or SVG favicon. A
 * square icon makes a better avatar than a banner, so og:image comes late. At most 8.
 */
export function logoCandidates(home: PageScan, manifest: ManifestFacts | null): LogoCandidate[] {
  const candidates: LogoCandidate[] = [];
  const add = (candidate: LogoCandidate) => {
    if (candidates.length < 8 && !candidates.some((known) => known.url === candidate.url)) candidates.push(candidate);
  };
  const touch = home.links
    .filter((link) => link.rel.includes('apple-touch-icon') || link.rel.includes('apple-touch-icon-precomposed'))
    .sort((a, b) => (largest(b.sizes) ?? 180) - (largest(a.sizes) ?? 180));
  for (const link of touch) add({ url: link.href, kind: 'apple-touch-icon', size: largest(link.sizes), source: page(home, 'link rel=apple-touch-icon') });
  for (const icon of manifest?.icons ?? []) {
    if ((icon.size ?? 0) >= 96) add({ url: icon.url, kind: 'manifest', size: icon.size, source: { kind: 'page', url: manifest!.url, signal: 'manifest icons' } });
  }
  for (const image of home.images) {
    if (!image.inHeader) continue;
    const named = LOGO_WORDS.test(`${image.src} ${image.alt} ${image.className} ${image.id}`);
    if (named && IMAGE_FILE.test(new URL(image.src).pathname)) add({ url: image.src, kind: 'header-image', size: null, source: page(home, 'header image named like a logo') });
  }
  const organization = organizationOf(home);
  const ldLogo = organization?.logo;
  const ldUrl = typeof ldLogo === 'string' ? ldLogo : ldLogo && typeof ldLogo === 'object' ? (ldLogo as Record<string, unknown>).url : null;
  if (typeof ldUrl === 'string') {
    const resolved = resolveUrl(ldUrl, home.url);
    if (resolved) add({ url: resolved, kind: 'json-ld', size: null, source: page(home, 'json-ld Organization.logo') });
  }
  const og = home.meta.get('og:image') ?? home.meta.get('og:image:url');
  const ogUrl = og ? resolveUrl(og, home.url) : null;
  if (ogUrl) add({ url: ogUrl, kind: 'og:image', size: null, source: page(home, 'og:image') });
  for (const link of home.links) {
    if (!link.rel.includes('icon')) continue;
    if (/\.(png|svg)(\?|#|$)/i.test(new URL(link.href).pathname) || /png|svg/i.test(link.type ?? '')) {
      add({ url: link.href, kind: 'favicon', size: largest(link.sizes), source: page(home, 'link rel=icon') });
    }
  }
  return candidates;
}

/** `meta theme-color` (and `msapplication-TileColor`) as colors. */
export function metaColors(home: PageScan): Array<{ hex: string; source: FindingSource }> {
  const colors: Array<{ hex: string; source: FindingSource }> = [];
  for (const key of ['theme-color', 'msapplication-tilecolor']) {
    const value = home.meta.get(key);
    const hex = value ? normalizeHex(value) : null;
    if (hex) colors.push({ hex, source: page(home, `meta ${key}`) });
  }
  return colors;
}

const ABOUT_PATHS = /^\/(about|about-us|aboutus|company|our-story|who-we-are|team|our-team)\/?$/i;

/** The About page the homepage links, on the same site: by its path, else by a link titled "About". */
export function aboutLink(home: PageScan): string | null {
  const homeHost = new URL(home.url).hostname.replace(/^www\./, '');
  const sameSite = (href: string) => {
    const url = new URL(href);
    return url.hostname.replace(/^www\./, '') === homeHost && url.href !== home.url;
  };
  const byPath = home.anchors.find((anchor) => sameSite(anchor.href) && ABOUT_PATHS.test(new URL(anchor.href).pathname));
  if (byPath) return stripHash(byPath.href);
  const byText = home.anchors.find((anchor) => sameSite(anchor.href) && /^about( us)?$/i.test(anchor.text.trim()));
  return byText ? stripHash(byText.href) : null;
}

const stripHash = (href: string) => href.replace(/#.*$/, '');

/** What a site calls these pages, in a path of one word (`/docs`) or a host's first word (`docs.acme.example`). */
const LINK_WORDS = new Map<string, CompanyLinkKind>([
  ['help', 'help'],
  ['support', 'help'],
  ['docs', 'docs'],
  ['changelog', 'changelog'],
  ['whats-new', 'changelog'],
  ['releases', 'changelog'],
  ['blog', 'blog'],
  ['news', 'blog'],
  ['pricing', 'pricing'],
  ['careers', 'careers'],
  ['jobs', 'careers'],
]);
const LINK_LENGTH = 300;
/** Letters, digits and `. _ ~ -` between single slashes: no percent codes, quotes or empty parts. */
const PLAIN_PATH = /^(?:\/[A-Za-z0-9._~-]+)*\/?$/;

/**
 * The company's help, docs, changelog, blog, pricing and jobs pages, as its homepage links them:
 * the first of each. People read these addresses and may hand them to an agent, so only plain https
 * ones count, on the homepage's own site or a name under it, and a link's words are never kept.
 * Hosts are compared as parsed, so a name that only looks like the site's, or starts with it, is
 * another site. None when the company's `domain` leads to a page further in on somebody else's site,
 * such as its profile on a social network: the pages there are that site's own.
 */
export function siteLinks(home: PageScan, domain: string): CompanyLink[] {
  const { hostname, pathname } = new URL(home.url);
  const site = hostname.replace(/^www\./, '');
  if (site !== domain && !site.endsWith(`.${domain}`) && pathname !== '/') return [];
  const found = new Map<CompanyLinkKind, string>();
  for (const { href } of home.anchors) {
    if (href.length > LINK_LENGTH || /[?#]/.test(href)) continue;
    const url = new URL(href);
    const under = url.hostname.endsWith(`.${site}`);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) continue;
    if ((url.hostname !== site && !under) || !PLAIN_PATH.test(url.pathname)) continue;
    const kind =
      LINK_WORDS.get(url.pathname.replace(/^\/|\/$/g, '').toLowerCase()) ?? (under ? LINK_WORDS.get(url.hostname.slice(0, url.hostname.indexOf('.'))) : undefined);
    if (kind && !found.has(kind)) found.set(kind, href);
  }
  return COMPANY_LINK_KINDS.filter((kind) => found.has(kind)).map((kind) => ({ kind, url: found.get(kind)! }));
}
