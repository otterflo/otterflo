// Reads a company's public site for the onboarding lookup (contracts/onboarding.md, "Company
// lookup"): the homepage, the About page it links, its web manifest and a logo, each through the
// safe fetcher. Framework-free: the service stores what this returns.
import { classifyBusiness } from './business-types.js';
import { addDistinct, isNearWhite, isNeutral, normalizeHex, pngColors, pngSize, svgColors } from './colors.js';
import type { EnrichmentProvider } from './enrichment.js';
import { aboutLink, findDescription, findName, logoCandidates, type ManifestFacts, manifestLink, metaColors, parseManifest, siteLinks } from './findings.js';
import { decodeHtml, type PageScan, scanHtml } from './html.js';
import {
  CHECK_IDS,
  type CheckId,
  type Checks,
  type ColorFinding,
  type EnrichmentFinding,
  type Findings,
  type FindingSource,
  type LogoFinding,
  type PageText,
} from './onboarding-types.js';
import { FetchError, type SafeFetcher } from './safe-fetch.js';
import { detectTools } from './tool-patterns.js';
import { domainOfHost, type Website } from './website.js';

/** A whole lookup's time: after it, nothing optional is fetched. */
export const LOOKUP_BUDGET_MS = 20_000;
/** Logo candidates downloaded at most. */
const LOGO_TRIES = 3;

export interface CompanyRead {
  findings: Findings;
  pages: PageText[];
  logo: { bytes: Buffer; mediaType: string } | null;
  checks: Checks;
  pagesRead: number;
}

export interface Progress {
  checks: Checks;
  pagesRead: number;
}

export const pendingChecks = (): Checks => Object.fromEntries(CHECK_IDS.map((id) => [id, 'pending'])) as Checks;

/** Every check still pending marked skipped: what a failed lookup shows. */
export const skipPending = (checks: Checks): Checks =>
  Object.fromEntries(CHECK_IDS.map((id) => [id, checks[id] === 'pending' ? 'skipped' : checks[id]])) as Checks;

/** The homepage addresses to try, in order: the site as given, its www name, then plain http. */
function homepageUrls(website: Website): string[] {
  const urls = [website.url];
  if (!website.host.startsWith('www.')) urls.push(`https://www.${website.host}/`);
  urls.push(`http://${website.host}/`);
  return urls;
}

/** Failures worth trying the next homepage address for: nothing answered. */
const TRY_NEXT = new Set(['unreachable', 'timeout']);

export async function readCompany(
  website: Website,
  fetcher: SafeFetcher,
  options: { enrichment: EnrichmentProvider | null; onProgress?: (progress: Progress) => Promise<void> | void; budgetMs?: number },
): Promise<CompanyRead> {
  const deadline = Date.now() + (options.budgetMs ?? LOOKUP_BUDGET_MS);
  const timeLeft = () => Date.now() < deadline;
  const checks = pendingChecks();
  let pagesRead = 0;
  const set = (id: CheckId, found: boolean) => {
    checks[id] = found ? 'found' : 'none';
  };
  const progress = async () => options.onProgress?.({ checks: { ...checks }, pagesRead });

  // The homepage: a site that doesn't answer fails the lookup.
  let home: PageScan | null = null;
  const failures: FetchError[] = [];
  for (const url of homepageUrls(website)) {
    if (!timeLeft()) break;
    try {
      const fetched = await fetcher.fetch(url, 'html', deadline);
      home = scanHtml(decodeHtml(fetched.body), fetched.url);
      break;
    } catch (error) {
      const failure = error instanceof FetchError ? error : new FetchError('unreachable', `${website.host} couldn't be reached.`);
      // A private address, a refusal or an answer that isn't a page ends it: another address won't differ.
      if (!TRY_NEXT.has(failure.code)) throw failure;
      failures.push(failure);
    }
  }
  // A site that answered too slowly says more than an address that didn't answer at all.
  if (!home) throw failures.find((failure) => failure.code === 'timeout') ?? failures[0] ?? new FetchError('timeout', `${website.host} took too long to answer.`);
  pagesRead = 1;
  checks.homepage = 'found';
  await progress();

  // The manifest and the About page: optional, so their failures are skipped.
  let manifest: ManifestFacts | null = null;
  const manifestUrl = manifestLink(home);
  if (manifestUrl && timeLeft()) {
    const fetched = await fetcher.fetch(manifestUrl, 'manifest', deadline).catch(() => null);
    manifest = fetched ? parseManifest(fetched.body, fetched.url) : null;
  }
  const pages: PageScan[] = [home];
  const about = aboutLink(home);
  if (about && timeLeft()) {
    const fetched = await fetcher.fetch(about, 'html', deadline).catch(() => null);
    if (fetched) {
      pages.push(scanHtml(decodeHtml(fetched.body), fetched.url));
      pagesRead += 1;
    }
  }

  const domain = domainOfHost(new URL(home.url).hostname);
  const name = findName(pages, domain, manifest?.name ?? manifest?.shortName ?? null, manifest?.url ?? null);
  set('name', name.source.kind !== 'domain');
  const description = findDescription(pages);
  set('description', !!description);
  const tools = detectTools(pages);
  set('tools', tools.length > 0);
  const businessType = classifyBusiness(pages, tools);
  set('businessType', businessType.value !== 'other');
  await progress();

  // The logo: the first candidate that downloads as an image.
  const candidates = logoCandidates(home, manifest);
  let logo: LogoFinding | null = null;
  let logoBytes: { bytes: Buffer; mediaType: string } | null = null;
  for (const candidate of candidates.slice(0, LOGO_TRIES)) {
    if (!timeLeft()) break;
    const fetched = await fetcher.fetch(candidate.url, 'image', deadline).catch(() => null);
    if (!fetched || !fetched.body.length) continue;
    const size = imageSize(fetched.body, fetched.mediaType);
    logo = { url: fetched.url, kind: candidate.kind, mediaType: fetched.mediaType, width: size?.width ?? null, height: size?.height ?? null, source: candidate.source };
    logoBytes = { bytes: fetched.body, mediaType: fetched.mediaType };
    break;
  }
  set('logo', !!logo);

  // Colors: the meta tags, the manifest, then the logo's own.
  const colorSources: Array<{ hex: string; source: FindingSource }> = [...metaColors(home)];
  if (manifest?.themeColor) colorSources.push({ hex: manifest.themeColor, source: { kind: 'page', url: manifest.url, signal: 'manifest theme_color' } });
  if (manifest?.backgroundColor) colorSources.push({ hex: manifest.backgroundColor, source: { kind: 'page', url: manifest.url, signal: 'manifest background_color' } });
  if (logo && logoBytes) {
    const fromLogo =
      logoBytes.mediaType === 'image/svg+xml' ? svgColors(logoBytes.bytes.toString('utf8')) : logoBytes.mediaType === 'image/png' ? pngColors(logoBytes.bytes) : [];
    for (const hex of fromLogo) colorSources.push({ hex, source: { kind: 'logo', url: logo.url, signal: logoBytes.mediaType === 'image/png' ? 'logo pixels' : 'logo fill colors' } });
  }
  const colors = pickColors(colorSources);
  set('colors', colors.length > 0);
  await progress();

  // Enrichment, when a provider is configured.
  let enrichment: EnrichmentFinding | null = null;
  if (options.enrichment) {
    const provider = options.enrichment;
    const result = await Promise.race([
      provider.enrich(domain).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000).unref()),
    ]);
    if (result && (result.size || result.location || result.industry)) {
      enrichment = {
        size: result.size?.slice(0, 40) ?? null,
        location: result.location?.slice(0, 100) ?? null,
        industry: result.industry?.slice(0, 60) ?? null,
        source: { kind: 'enrichment', provider: provider.name },
      };
    }
    set('enrichment', !!enrichment);
  } else {
    checks.enrichment = 'skipped';
  }

  const findings: Findings = {
    name,
    logo,
    logoCandidates: candidates,
    colors,
    description,
    businessType,
    tools,
    enrichment,
    pages: pages.map((scan) => ({ url: scan.url, title: scan.title })),
    links: siteLinks(home, website.domain),
  };
  const pageTexts = pages.map((scan) => ({ url: scan.url, title: scan.title, text: [scan.title, scan.meta.get('description'), scan.text].filter(Boolean).join('\n') }));
  return { findings, pages: pageTexts, logo: logoBytes, checks, pagesRead };
}

/** At most 5 distinct colors, the accent (the first that isn't near white, black or gray) first. */
export function pickColors(found: Array<{ hex: string; source: FindingSource }>): ColorFinding[] {
  const distinct: string[] = [];
  const sources = new Map<string, FindingSource>();
  for (const { hex, source } of found) {
    const normal = normalizeHex(hex);
    // White is every site's background, not its brand.
    if (!normal || isNearWhite(normal)) continue;
    const before = distinct.length;
    addDistinct(distinct, normal);
    if (distinct.length > before) sources.set(normal, source);
  }
  const accent = distinct.find((hex) => !isNeutral(hex));
  const ordered = accent ? [accent, ...distinct.filter((hex) => hex !== accent)] : distinct;
  return ordered.slice(0, 5).map((hex) => ({ hex, role: hex === accent ? 'accent' : 'other', source: sources.get(hex)! }));
}

/** An image's size: a PNG's header, or an SVG's width and height (or viewBox). */
export function imageSize(bytes: Buffer, mediaType: string): { width: number; height: number } | null {
  if (mediaType === 'image/png') return pngSize(bytes);
  if (mediaType === 'image/svg+xml') {
    const head = bytes.subarray(0, 4_000).toString('utf8');
    const tag = /<svg\b[^>]*>/i.exec(head)?.[0] ?? '';
    const width = Number(/\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i.exec(tag)?.[1]);
    const height = Number(/\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i.exec(tag)?.[1]);
    if (width > 0 && height > 0) return { width: Math.round(width), height: Math.round(height) };
    const box = /\bviewbox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(tag);
    if (box) return { width: Math.round(Number(box[1])), height: Math.round(Number(box[2])) };
  }
  return null;
}
