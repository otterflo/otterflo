/**
 * What the first step of a new company shows until its workspace is made, from the reading of its
 * website. A plain function, tested without a browser.
 */
import type { Lookup } from "./types";

export type CompanyScreen =
  /** A personal address says nothing about a company: its website is asked for. */
  | "website"
  /** The website is being read. */
  | "reading"
  /** What it said, to change and to confirm. */
  | "findings"
  /** To fill in: there is no website, it couldn't be read, or they rather do it themselves. */
  | "plain";

/**
 * `plain` is the person's own choice on this page, which the server doesn't keep until the company is
 * confirmed. What a lookup found is held back until the email is verified: without that
 * (`verified: false`) there is nothing to wait for.
 */
export function companyScreen(lookup: Lookup | null, { plain, verified = true }: { plain: boolean; verified?: boolean }): CompanyScreen {
  if (plain) return "plain";
  if (!lookup || lookup.status === "needs_website") return "website";
  if (lookup.status === "failed") return "plain";
  if (lookup.status === "running") return "reading";
  if (lookup.held || !lookup.findings) return verified ? "reading" : "plain";
  return "findings";
}
