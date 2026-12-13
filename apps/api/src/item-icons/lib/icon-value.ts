// An item's icon as one short string (contracts/icons-and-design-links.md, "The value"), the same in
// a task's or project.md's front matter, design.json, the database and on the wire:
//   - an emoji, as itself: "🎄";
//   - a curated icon in one of the eight icon colors: "icon:star:red";
//   - an image uploaded in the workspace: "upload:<id>".
// Reading is lenient (a value that isn't an icon reads as none, and is never a file's error);
// writing through the API is strict (checkIcon). Framework-free.

export const MAX_ICON_LENGTH = 64;

/** Existing item icons keep their names. Only the listed of- names select Otterflo's folder glyphs. */
export const ICON_NAMES = [
  'star', 'heart', 'flag', 'calendar', 'chart', 'mail', 'camera', 'pin', 'bolt', 'leaf', 'book', 'folder',
  'rocket', 'target', 'bulb', 'chat', 'bell', 'bookmark', 'briefcase', 'code', 'globe', 'home', 'image', 'key',
  'lock', 'megaphone', 'music', 'palette', 'people', 'puzzle', 'shield', 'tag', 'trophy', 'truck', 'video', 'wrench',
  // General
  'of-star', 'of-heart', 'of-flag', 'of-calendar', 'of-chart', 'of-mail', 'of-camera', 'of-pin', 'of-bolt', 'of-leaf',
  'of-book', 'of-folder', 'of-rocket', 'of-target', 'of-bulb', 'of-chat', 'of-bell', 'of-bookmark', 'of-briefcase',
  'of-code', 'of-globe', 'of-home', 'of-image', 'of-key', 'of-lock', 'of-megaphone', 'of-music', 'of-palette',
  'of-people', 'of-puzzle', 'of-shield', 'of-tag', 'of-trophy', 'of-truck', 'of-video', 'of-wrench',
  // Departments and industries
  'of-cube', 'of-headset', 'of-scales', 'of-bank', 'of-bag', 'of-medical', 'of-factory', 'of-cap', 'of-hardhat',
  'of-cloche', 'of-building', 'of-plane', 'of-gear', 'of-flask', 'of-database', 'of-sprout',
  // Growth and marketing
  'of-seo', 'of-aeo', 'of-gtm', 'of-paid-search', 'of-social-media', 'of-content', 'of-email-marketing', 'of-brand',
  'of-growth', 'of-demand-generation', 'of-events', 'of-product-marketing',
  // Engineering
  'of-frontend', 'of-backend', 'of-full-stack', 'of-mobile', 'of-api', 'of-platform', 'of-devops', 'of-cloud', 'of-sre',
  'of-qa', 'of-developer-tools', 'of-integrations',
  // Revenue and success
  'of-sales-development', 'of-enterprise-sales', 'of-account-management', 'of-customer-success', 'of-onboarding',
  'of-rev-ops', 'of-sales-enablement', 'of-solutions', 'of-channel-sales', 'of-customer-experience', 'of-retention',
  'of-field-sales',
  // AI and data
  'of-ai', 'of-ml', 'of-data-science', 'of-data-engineering', 'of-analytics', 'of-bi', 'of-ai-agents', 'of-automation',
  'of-governance', 'of-mlops', 'of-visualization', 'of-experimentation',
  // Product and creative
  'of-product-ops', 'of-user-research', 'of-ux', 'of-ui', 'of-design-systems', 'of-prototyping', 'of-illustration',
  'of-motion', 'of-copywriting', 'of-localization', 'of-accessibility', 'of-web-design',
  // Finance and people
  'of-accounting', 'of-payroll', 'of-fpa', 'of-treasury', 'of-billing', 'of-tax', 'of-recruiting', 'of-people-ops',
  'of-learning', 'of-benefits', 'of-workplace', 'of-leadership',
  // Operations and risk
  'of-procurement', 'of-supply-chain', 'of-inventory', 'of-fulfillment', 'of-quality-control', 'of-facilities', 'of-it',
  'of-compliance', 'of-privacy', 'of-audit', 'of-risk', 'of-contracts',
] as const;

/** The eight icon colors, from the board. */
export const ICON_COLORS = ['navy', 'blue', 'teal', 'red', 'orange', 'pink', 'amber', 'gray'] as const;

export type IconValue =
  | { kind: 'emoji'; emoji: string }
  | { kind: 'icon'; name: string; color: string }
  | { kind: 'upload'; id: string };

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICTOGRAPHIC = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const LETTER_DIGIT_OR_SPACE = /[\p{L}\p{N}\s]/u;

/** 1 to 16 characters, at least one an emoji, no letters, digits or spaces. */
export function isEmoji(text: string): boolean {
  const length = [...text].length;
  return length >= 1 && length <= 16 && PICTOGRAPHIC.test(text) && !LETTER_DIGIT_OR_SPACE.test(text);
}

/**
 * Reads an icon value as a file or row holds it; null for anything that isn't one. Names follow
 * the pattern only: a newer client's name is kept (and drawn as the type icon by clients that
 * don't know it).
 */
export function parseIcon(value: unknown): IconValue | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > MAX_ICON_LENGTH) return null;
  if (text.startsWith('icon:')) {
    const parts = text.split(':');
    if (parts.length !== 3 || !NAME.test(parts[1]!) || !NAME.test(parts[2]!)) return null;
    return { kind: 'icon', name: parts[1]!, color: parts[2]! };
  }
  if (text.startsWith('upload:')) {
    const id = text.slice('upload:'.length);
    return UUID.test(id) ? { kind: 'upload', id: id.toLowerCase() } : null;
  }
  return isEmoji(text) ? { kind: 'emoji', emoji: text } : null;
}

export function formatIcon(icon: IconValue): string {
  if (icon.kind === 'emoji') return icon.emoji;
  if (icon.kind === 'icon') return `icon:${icon.name}:${icon.color}`;
  return `upload:${icon.id}`;
}

/** A value as stored: the canonical string, or null when it isn't an icon. */
export function readIcon(value: unknown): string | null {
  const icon = parseIcon(value);
  return icon ? formatIcon(icon) : null;
}

/**
 * Checks a value a person sets through the API: an icon, with a name and color this server knows.
 * Answers the canonical string, or a plain-words reason it can't be used.
 */
export function checkIcon(value: string): { icon: string } | { error: string } {
  const icon = parseIcon(value);
  if (!icon) return { error: 'That isn\'t an icon. Use an emoji, "icon:<name>:<color>" or "upload:<id>".' };
  if (icon.kind === 'icon') {
    if (!(ICON_NAMES as readonly string[]).includes(icon.name)) return { error: `"${icon.name}" isn't one of Otterflo's icons.` };
    if (!(ICON_COLORS as readonly string[]).includes(icon.color)) return { error: `"${icon.color}" isn't one of the icon colors: ${ICON_COLORS.join(', ')}.` };
  }
  return { icon: formatIcon(icon) };
}
