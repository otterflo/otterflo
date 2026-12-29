// Teams suggested for each business type (contracts/onboarding.md, "Teams", W57): a static table.
// Framework-free.
import type { TeamColor } from '../../teams/lib/team-colors.js';
import { defaultTeamIcon, type TeamIcon } from '../../teams/lib/team-icons.js';
import type { BusinessType } from './onboarding-types.js';

export interface SuggestedTeam {
  key: string;
  name: string;
  color: TeamColor;
  icon: TeamIcon;
  /** Folders (`name/`) and Markdown files (`name.md`) made in the team's folder. */
  starters: string[];
  on: boolean;
  note: string | null;
}

interface Template {
  name: string;
  /** Set when the icon its name would get says too little, or is another suggested team's. */
  icon?: TeamIcon;
  starters: string[];
}

const TEMPLATES: Record<string, Template> = {
  development: { name: 'Development', starters: ['incidents/', 'architecture.md'] },
  product: { name: 'Product', icon: 'data', starters: ['roadmap.md', 'specs/', 'feedback.md'] },
  marketing: { name: 'Marketing', starters: ['campaigns/', 'brand.md'] },
  sales: { name: 'Sales', starters: ['accounts/', 'playbook.md', 'pricing.md'] },
  support: { name: 'Support', starters: ['help-center/', 'conversations/', 'macros.md'] },
  'customer-success': { name: 'Customer success', icon: 'people', starters: ['accounts/', 'onboarding.md'] },
  'customer-support': { name: 'Customer support', starters: ['help-center/', 'conversations/', 'macros.md'] },
  'patient-support': { name: 'Patient support', icon: 'support', starters: ['help-center/', 'conversations/', 'macros.md'] },
  operations: { name: 'Operations', starters: ['processes/', 'vendors.md'] },
  finance: { name: 'Finance', starters: ['budgets/', 'reports/'] },
  compliance: { name: 'Compliance', starters: ['policies/', 'audits/'] },
  design: { name: 'Design', starters: ['brand/', 'reviews/'] },
  'client-services': { name: 'Client services', icon: 'briefcase', starters: ['clients/', 'briefs/'] },
  delivery: { name: 'Delivery', icon: 'code', starters: ['Projects/', 'retros/'] },
  programs: { name: 'Programs', icon: 'people', starters: ['programs/', 'impact.md'] },
  fundraising: { name: 'Fundraising', icon: 'chart', starters: ['donors/', 'grants/'] },
  communications: { name: 'Communications', icon: 'megaphone', starters: ['stories/', 'newsletter/'] },
  admissions: { name: 'Admissions', icon: 'people', starters: ['applications/', 'faq.md'] },
};

/** For each business type: the teams on, then the ones offered but off with why. */
const BY_TYPE: Record<BusinessType, { on: string[]; off?: { key: string; note: string } }> = {
  software: { on: ['development', 'product', 'marketing', 'sales', 'support'], off: { key: 'customer-success', note: 'Common at software companies over 50 people' } },
  agency: { on: ['client-services', 'delivery', 'design', 'marketing', 'sales'], off: { key: 'finance', note: 'Common once billing gets busy' } },
  ecommerce: { on: ['operations', 'marketing', 'customer-support', 'product', 'finance'], off: { key: 'design', note: 'Common when the brand is made in-house' } },
  healthcare: { on: ['operations', 'patient-support', 'marketing', 'finance', 'compliance'], off: { key: 'sales', note: 'Common when selling to other practices' } },
  services: { on: ['delivery', 'sales', 'marketing', 'operations', 'finance'], off: { key: 'customer-success', note: 'Common with retainers' } },
  nonprofit: { on: ['programs', 'fundraising', 'communications', 'operations', 'finance'] },
  education: { on: ['programs', 'admissions', 'marketing', 'operations', 'finance'] },
  other: { on: ['operations', 'sales', 'marketing', 'support', 'finance'] },
};

/** General is saffron; new teams take these in turn. */
export const SUGGESTION_COLORS: readonly TeamColor[] = ['indigo', 'violet', 'magenta', 'red', 'orange'];

function suggestion(key: string, index: number, on: boolean, note: string | null): SuggestedTeam {
  const template = TEMPLATES[key]!;
  return {
    key,
    name: template.name,
    color: SUGGESTION_COLORS[index % SUGGESTION_COLORS.length]!,
    icon: template.icon ?? defaultTeamIcon(template.name),
    starters: [...template.starters],
    on,
    note,
  };
}

export function suggestedTeams(businessType: BusinessType): SuggestedTeam[] {
  const plan = BY_TYPE[businessType] ?? BY_TYPE.other;
  const teams = plan.on.map((key, index) => suggestion(key, index, true, null));
  if (plan.off) teams.push(suggestion(plan.off.key, teams.length, false, plan.off.note));
  return teams;
}

/** A starter's name: a folder (`specs/`) or a Markdown file (`roadmap.md`), safe as a file name. */
export const STARTER_PATTERN = /^(?!\.)[A-Za-z0-9][A-Za-z0-9 ._-]{0,60}(\/|\.md)$/;

/** The text a starter file begins with: its name as a heading. */
export function starterContent(fileName: string): string {
  const title = fileName.replace(/\.md$/, '').replace(/[-_]+/g, ' ').trim();
  return `# ${title.charAt(0).toUpperCase()}${title.slice(1)}\n`;
}
