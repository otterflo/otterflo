// The business type of a company, from its pages (contracts/onboarding.md, "Findings"): schema.org
// types first, then the tools it uses, then the words on its pages. One of a fixed list. Framework-free.
import type { PageScan } from './html.js';
import { BUSINESS_TYPE_LABELS, type BusinessType, type DetectedTool, type FindingSource } from './onboarding-types.js';

/** schema.org `@type`s that settle the type. */
const SCHEMA_TYPES: Record<string, BusinessType> = {
  softwareapplication: 'software',
  webapplication: 'software',
  mobileapplication: 'software',
  store: 'ecommerce',
  onlinestore: 'ecommerce',
  onlinebusiness: 'ecommerce',
  medicalclinic: 'healthcare',
  medicalorganization: 'healthcare',
  dentist: 'healthcare',
  physician: 'healthcare',
  hospital: 'healthcare',
  pharmacy: 'healthcare',
  ngo: 'nonprofit',
  nonprofit: 'nonprofit',
  educationalorganization: 'education',
  collegeoruniversity: 'education',
  school: 'education',
  professionalservice: 'services',
  legalservice: 'services',
  accountingservice: 'services',
  attorney: 'services',
};

/** Words and phrases on the pages, with their weight. */
const WORDS: Record<Exclude<BusinessType, 'other'>, Array<[RegExp, number]>> = {
  software: [
    [/\bsaas\b/, 3],
    [/\bsoftware\b/, 2],
    [/\bplatform\b/, 2],
    [/\bapi\b/, 2],
    [/\bintegrations?\b/, 1],
    [/\bdashboard\b/, 1],
    [/\bfree trial\b/, 2],
    [/\bbook a demo\b|\brequest a demo\b|\bget a demo\b/, 2],
    [/\bsign up\b|\bstart free\b/, 1],
    [/\bapp\b/, 1],
    [/\bautomat(e|ion)\b/, 1],
  ],
  agency: [
    [/\bagency\b/, 3],
    [/\bstudio\b/, 2],
    [/\bour work\b|\bcase stud(y|ies)\b|\bportfolio\b/, 2],
    [/\bclients\b/, 1],
    [/\bbranding\b|\bcampaigns?\b/, 1],
  ],
  ecommerce: [
    [/\badd to (cart|bag)\b/, 3],
    [/\bshop (now|all)\b/, 3],
    [/\bfree shipping\b/, 3],
    [/\bcart\b|\bcheckout\b/, 1],
    [/\bshop\b|\bstore\b/, 1],
    [/\breturns?\b/, 1],
  ],
  healthcare: [
    [/\bclinics?\b/, 2],
    [/\bpatients?\b/, 3],
    [/\bhealth ?care\b|\bmedical\b|\bhealth\b/, 2],
    [/\bdental\b|\bdentist\b|\bphysio(therapy)?\b|\btherapy\b/, 2],
    [/\bappointments?\b/, 1],
  ],
  services: [
    [/\bconsult(ing|ancy|ants?)\b/, 3],
    [/\bget a quote\b|\bfree quote\b/, 3],
    [/\blaw firm\b|\battorneys?\b|\baccountants?\b|\baccounting firm\b/, 3],
    [/\bour services\b/, 2],
    [/\bservices\b/, 1],
  ],
  nonprofit: [
    [/\bnon-?profit\b/, 3],
    [/\bcharity\b|\bcharitable\b/, 3],
    [/\bdonate\b|\bdonations?\b/, 3],
    [/\bvolunteer(s|ing)?\b/, 2],
    [/\bfoundation\b/, 1],
  ],
  education: [
    [/\bstudents?\b/, 2],
    [/\bcourses?\b|\bcurriculum\b/, 2],
    [/\bschool\b|\buniversity\b|\bacademy\b|\bcollege\b/, 2],
    [/\benrol(l|ment)\b|\badmissions?\b/, 2],
    [/\blearn(ing)?\b/, 1],
  ],
};

/** Tools that say what kind of business a site is. */
const TOOL_HINTS: Record<string, BusinessType> = { shopify: 'ecommerce' };

export interface BusinessTypeFinding {
  value: BusinessType;
  label: string;
  signals: string[];
  source: FindingSource;
}

function schemaTypes(record: Record<string, unknown>): string[] {
  const type = record['@type'];
  const list = Array.isArray(type) ? type : [type];
  return list.filter((item): item is string => typeof item === 'string').map((item) => item.toLowerCase());
}

/** The business type the pages point at; `other` when nothing stands out. */
export function classifyBusiness(pages: PageScan[], tools: DetectedTool[]): BusinessTypeFinding {
  const home = pages[0];
  const fallbackSource: FindingSource = home ? { kind: 'page', url: home.url, signal: 'page words' } : { kind: 'domain', signal: 'no pages' };
  for (const page of pages) {
    for (const record of page.jsonLd) {
      for (const type of schemaTypes(record)) {
        const value = SCHEMA_TYPES[type];
        if (value) {
          return { value, label: BUSINESS_TYPE_LABELS[value], signals: [`schema.org ${String(record['@type'])}`], source: { kind: 'page', url: page.url, signal: 'json-ld @type' } };
        }
      }
    }
  }
  for (const tool of tools) {
    const value = TOOL_HINTS[tool.id];
    if (value) return { value, label: BUSINESS_TYPE_LABELS[value], signals: [tool.name], source: tool.source };
  }
  const text = pages
    .map((page) => [page.title, page.meta.get('description'), page.meta.get('og:description'), page.h1, page.text.slice(0, 4_000)].filter(Boolean).join(' '))
    .join(' ')
    .toLowerCase();
  let best: { value: BusinessType; score: number; signals: string[] } = { value: 'other', score: 0, signals: [] };
  for (const [value, words] of Object.entries(WORDS) as Array<[BusinessType, Array<[RegExp, number]>]>) {
    let score = 0;
    const signals: string[] = [];
    for (const [pattern, weight] of words) {
      const match = pattern.exec(text);
      if (!match) continue;
      score += weight;
      signals.push(`"${match[0]}"`);
    }
    if (score > best.score) best = { value, score, signals };
  }
  // A word or two isn't enough to call it.
  if (best.score < 3) return { value: 'other', label: BUSINESS_TYPE_LABELS.other, signals: [], source: fallbackSource };
  return { value: best.value, label: BUSINESS_TYPE_LABELS[best.value], signals: best.signals.slice(0, 4), source: fallbackSource };
}
