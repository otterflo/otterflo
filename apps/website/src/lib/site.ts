/** Site-wide settings for otterflo.com. */

const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://otterflo.com").replace(/\/+$/, "");

export const site = {
  name: "Otterflo",
  title: "Otterflo: Files, tools and agents, in one place.",
  description:
    "A shared workspace for your team and every agent. Agents work with your access, and every change can be undone.",
  url: siteUrl,
  /**
   * Where "Get early access" and "Join the waitlist" go. Only the website is hosted for now, so
   * nothing links to the app: these open an email to us instead.
   */
  earlyAccessUrl: "mailto:support@otterflo.com?subject=Otterflo%20early%20access",
  /** Where "Talk to us" on the Enterprise tier goes. */
  contactUrl: "mailto:support@otterflo.com",
  /**
   * The public repository. null while the repository is private: every GitHub link, button and
   * icon is left out of the site.
   */
  githubUrl: null as string | null,
};

/** The link preview for every page (brands/otterflo/social-kit/links/og-1200x630.jpg). */
export const ogImage = {
  url: "/og.jpg",
  width: 1200,
  height: 630,
  alt: "Files, tools and agents, in one place. The Otterflo logo on a gradient from indigo through pink and orange to yellow, beside cards for a file, a read-only database and Claude Code working for Priya.",
};

/**
 * The "Open source, and yours to run" section (board L01). Off while open source is undecided;
 * set it to true to show the section again.
 */
export const SHOW_OPEN_SOURCE = false;

/** Header and footer links. Sections of the landing page stand in for pages that don't exist yet. */
export const nav = {
  product: "/#product",
  docs: "/#how-it-works",
  pricing: "/#pricing",
  terms: "/terms",
  privacy: "/privacy",
};
