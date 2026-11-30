// The tools a company's site shows it uses, from the pages' scripts and links (contracts/onboarding.md,
// "Findings"). Each tool has a few patterns; the first that matches gives the finding and its
// source. Framework-free.
import type { PageScan } from './html.js';
import type { DetectedTool, ToolCategory } from './onboarding-types.js';

interface ToolPattern {
  id: string;
  name: string;
  category: ToolCategory;
  /** Hosts (or host suffixes) of the scripts it loads. */
  scripts?: string[];
  /** Words in inline scripts. */
  inline?: string[];
  /** Hosts (or host suffixes) of links on the page. */
  links?: string[];
  /** Meta tags (`generator`) that name it. */
  generator?: RegExp;
}

export const TOOL_PATTERNS: readonly ToolPattern[] = [
  { id: 'intercom', name: 'Intercom', category: 'support', scripts: ['widget.intercom.io', 'js.intercomcdn.com'], inline: ['intercomSettings', 'Intercom('] },
  { id: 'zendesk', name: 'Zendesk', category: 'support', scripts: ['static.zdassets.com', 'zendesk.com'], inline: ['zESettings', 'zE('], links: ['zendesk.com'] },
  { id: 'crisp', name: 'Crisp', category: 'support', scripts: ['client.crisp.chat'], inline: ['$crisp', 'CRISP_WEBSITE_ID'] },
  { id: 'drift', name: 'Drift', category: 'support', scripts: ['js.driftt.com', 'drift.com'], inline: ['drift.load('] },
  { id: 'helpscout', name: 'Help Scout', category: 'support', scripts: ['beacon-v2.helpscout.net'], inline: ['Beacon('] },
  { id: 'freshdesk', name: 'Freshdesk', category: 'support', scripts: ['freshdesk.com', 'freshchat.com', 'wchat.freshchat.com'], links: ['freshdesk.com'] },
  { id: 'hubspot', name: 'HubSpot', category: 'crm', scripts: ['js.hs-scripts.com', 'js.hsforms.net', 'js.hs-analytics.net', 'js.hs-banner.com', 'js.usemessages.com'], inline: ['_hsq', 'hbspt.forms'] },
  { id: 'salesforce', name: 'Salesforce', category: 'crm', scripts: ['pi.pardot.com', 'cdn.pardot.com', 'force.com'], inline: ['piAId', 'pardot'] },
  { id: 'stripe', name: 'Stripe', category: 'payments', scripts: ['js.stripe.com', 'checkout.stripe.com'], links: ['buy.stripe.com', 'checkout.stripe.com', 'billing.stripe.com'] },
  { id: 'segment', name: 'Segment', category: 'analytics', scripts: ['cdn.segment.com', 'cdn.segment.io'], inline: ['analytics.load(', 'segment.com/analytics.js'] },
  { id: 'google-analytics', name: 'Google Analytics', category: 'analytics', scripts: ['googletagmanager.com/gtag/js', 'google-analytics.com'], inline: ["gtag('config'", 'gtag("config"', 'GoogleAnalyticsObject'] },
  { id: 'google-tag-manager', name: 'Google Tag Manager', category: 'analytics', scripts: ['googletagmanager.com/gtm.js'], inline: ['googletagmanager.com/gtm.js', "'gtm.start'", '"gtm.start"'] },
  { id: 'hotjar', name: 'Hotjar', category: 'analytics', scripts: ['static.hotjar.com'], inline: ['hjSettings'] },
  { id: 'posthog', name: 'PostHog', category: 'analytics', scripts: ['posthog.com', 'posthog-js'], inline: ['posthog.init('] },
  { id: 'plausible', name: 'Plausible', category: 'analytics', scripts: ['plausible.io'] },
  { id: 'notion', name: 'Notion', category: 'docs', links: ['notion.site', 'notion.so'] },
  { id: 'linear', name: 'Linear', category: 'engineering', links: ['linear.app'] },
  { id: 'github', name: 'GitHub', category: 'engineering', links: ['github.com'] },
  { id: 'shopify', name: 'Shopify', category: 'commerce', scripts: ['cdn.shopify.com', 'myshopify.com'], inline: ['Shopify.shop', 'window.Shopify'], links: ['myshopify.com'], generator: /shopify/i },
  { id: 'mailchimp', name: 'Mailchimp', category: 'marketing', scripts: ['chimpstatic.com', 'list-manage.com'], links: ['list-manage.com', 'mailchi.mp'] },
  { id: 'calendly', name: 'Calendly', category: 'scheduling', scripts: ['assets.calendly.com'], links: ['calendly.com'] },
  { id: 'typeform', name: 'Typeform', category: 'forms', scripts: ['embed.typeform.com'], links: ['typeform.com'] },
  { id: 'wordpress', name: 'WordPress', category: 'website', scripts: ['/wp-content/', '/wp-includes/'], generator: /wordpress/i },
  { id: 'webflow', name: 'Webflow', category: 'website', scripts: ['webflow.js', 'website-files.com', 'assets.website-files.com'], generator: /webflow/i },
];

/** Whether a URL's host is `host` or ends in `.host`; patterns with a `/` match the URL's text. */
function urlMatches(url: string, pattern: string): boolean {
  if (pattern.includes('/')) return url.toLowerCase().includes(pattern.toLowerCase());
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === pattern || host.endsWith(`.${pattern}`);
}

/** The tools the pages show, each once, with the page and signal it was seen on. */
export function detectTools(pages: PageScan[]): DetectedTool[] {
  const found = new Map<string, DetectedTool>();
  for (const tool of TOOL_PATTERNS) {
    for (const page of pages) {
      const signal = signalOf(tool, page);
      if (!signal) continue;
      found.set(tool.id, { id: tool.id, name: tool.name, category: tool.category, source: { kind: 'page', url: page.url, signal } });
      break;
    }
  }
  return [...found.values()];
}

function signalOf(tool: ToolPattern, page: PageScan): string | null {
  for (const script of page.scripts) {
    const match = script.src ? tool.scripts?.find((pattern) => urlMatches(script.src!, pattern)) : undefined;
    if (match) return `script ${match}`;
  }
  for (const script of page.scripts) {
    if (!script.inline) continue;
    const match = tool.inline?.find((word) => script.inline.includes(word));
    if (match) return `inline script ${match}`;
  }
  for (const link of page.links) {
    const match = tool.scripts?.find((pattern) => urlMatches(link.href, pattern));
    if (match && (link.rel.includes('preconnect') || link.rel.includes('dns-prefetch') || link.rel.includes('stylesheet'))) return `link ${match}`;
  }
  for (const anchor of page.anchors) {
    const match = tool.links?.find((pattern) => urlMatches(anchor.href, pattern));
    if (match) return `link ${match}`;
  }
  const generator = page.meta.get('generator');
  if (generator && tool.generator?.test(generator)) return 'meta generator';
  return null;
}
