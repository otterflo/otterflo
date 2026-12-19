/*
 * A few of Otterflo's verified skills (contracts/skills-catalog.md), for the fake skills client's
 * galleries and tests. The real list comes from the API (`GET …/skills/catalog`).
 */
import type { CatalogSkill } from "../types";

export const FAKE_CATALOG_VERSION = "2026-12-19";

export const FAKE_CATALOG: readonly Omit<CatalogSkill, "added">[] = [
  { id: "research-a-company", title: "Research a company", category: "research", summary: "A one-page brief: what they do, who leads, recent news and hiring.", worksWith: ["lookups"], updatedAt: "2026-12-19T00:00:00.000Z" },
  { id: "plan-a-social-week", title: "Plan a social week", category: "marketing", summary: "Seven days of posts from one brief, drafted for review before anything goes out.", worksWith: ["hootsuite"], updatedAt: "2026-12-19T00:00:00.000Z" },
  { id: "turn-notes-into-a-proposal", title: "Turn notes into a proposal", category: "sales", summary: "Meeting notes in, a proposal in your template out, with scope and price.", worksWith: ["google-drive"], updatedAt: "2026-12-19T00:00:00.000Z" },
  { id: "follow-up-after-a-demo", title: "Follow up after a demo", category: "sales", summary: "A short note that recaps what they saw, answers what they asked, and names the next step.", worksWith: ["hubspot"], updatedAt: "2026-12-19T00:00:00.000Z" },
  { id: "review-a-pull-request", title: "Review a pull request", category: "engineering", summary: "Reads the change against its purpose, then comments on what matters first.", worksWith: ["github"], updatedAt: "2026-12-19T00:00:00.000Z" },
  { id: "close-the-month", title: "Close the month", category: "finance", summary: "Reconcile, check open invoices and write the month's summary for the owners.", worksWith: ["quickbooks"], updatedAt: "2026-12-19T00:00:00.000Z" },
];
