/*
 * The IMAP form as plain functions (contracts/plugins.md, "IMAP mailboxes"): what it sends, the
 * sending server it guesses, and its three checks in words.
 */
import { isApiError } from "@/lib/http/errors";
import type { ImapForm, MailCheck, MailCheckId, MailCheckResult, MailLookup, MailSecurity, OwnerChoice, UsedByEntry } from "./types";

export interface ImapDraft {
  owner: OwnerChoice;
  usedBy: UsedByEntry[];
  host: string;
  port: string;
  security: MailSecurity;
  /** The mailbox's address, which is also its login (a missing IMAP `username` is the email). */
  username: string;
  password: string;
  /** Null: the guess from the incoming server, with the same username and password. */
  smtp: { host: string; port: string; security: MailSecurity } | null;
}

export const DEFAULT_PORTS: Record<MailSecurity, { imap: number; smtp: number }> = {
  tls: { imap: 993, smtp: 465 },
  starttls: { imap: 143, smtp: 587 },
};

export const SECURITY_LABELS: Record<MailSecurity, string> = { tls: "SSL/TLS", starttls: "STARTTLS" };

export function emptyImapDraft(owner: OwnerChoice): ImapDraft {
  return { owner, usedBy: [], host: "", port: "993", security: "tls", username: "", password: "", smtp: null };
}

/** `imap.acme.example` → `smtp.acme.example`; any other host sends through itself. */
export function guessSmtpHost(imapHost: string): string {
  const host = imapHost.trim();
  return /^imap\./i.test(host) ? `smtp.${host.slice(5)}` : host;
}

/** The sending server as it will be tried: the person's own, or the guess. */
export function sendingServer(draft: ImapDraft): { host: string; port: number; security: MailSecurity } {
  if (draft.smtp) return { host: draft.smtp.host.trim(), port: Number(draft.smtp.port) || DEFAULT_PORTS[draft.smtp.security].smtp, security: draft.smtp.security };
  return { host: guessSmtpHost(draft.host), port: DEFAULT_PORTS.tls.smtp, security: "tls" };
}

/** "smtp.acme.example · 465 · same username and password". */
export function sendingLine(draft: ImapDraft): string {
  const smtp = sendingServer(draft);
  return smtp.host ? `${smtp.host} · ${smtp.port} · same username and password` : "Same server, same username and password";
}

/** What's missing before a test or a connect, by field; empty when it can go. */
export function imapProblems(draft: ImapDraft): Partial<Record<"host" | "port" | "username" | "password" | "usedBy" | "smtp", string>> {
  const problems: Partial<Record<"host" | "port" | "username" | "password" | "usedBy" | "smtp", string>> = {};
  if (!draft.host.trim()) problems.host = "Add the incoming server.";
  const port = Number(draft.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.port = "A port from 1 to 65535.";
  if (!/^[^\s@]+@[^\s@]+$/.test(draft.username.trim())) problems.username = "The mailbox's email address, such as sales@acme.example.";
  if (!draft.password) problems.password = "Paste the app password.";
  else if (draft.password.length > 512 || /[^\x20-\x7e]/.test(draft.password)) problems.password = "That doesn't look like an app password.";
  if (draft.owner === "workspace" && draft.usedBy.length === 0) problems.usedBy = "Pick a team folder.";
  if (draft.smtp && !draft.smtp.host.trim()) problems.smtp = "Add the sending server.";
  return problems;
}

/** The body of `POST …/plugins/accounts/imap`. */
export function imapBody(draft: ImapDraft, dryRun: boolean): ImapForm {
  const email = draft.username.trim();
  const smtp = sendingServer(draft);
  return {
    owner: draft.owner,
    ...(draft.owner === "workspace" ? { usedBy: draft.usedBy.map(({ teamId, folder }) => ({ teamId, folder })) } : {}),
    email,
    password: draft.password,
    imap: { host: draft.host.trim(), port: Number(draft.port), security: draft.security },
    ...(smtp.host ? { smtp: { host: smtp.host, port: smtp.port, security: smtp.security } } : {}),
    dryRun,
  };
}

const CHECK_TITLES: Record<MailCheckId, { ok: string; failed: string; waiting: string }> = {
  sign_in: { ok: "Signed in", failed: "Couldn't sign in", waiting: "Sign in" },
  inbox: { ok: "Found the inbox", failed: "Couldn't read the inbox", waiting: "Find the inbox" },
  send: { ok: "Can send", failed: "Can't send", waiting: "Send" },
};

/** A check's title: "Signed in", "Couldn't sign in", "Sign in" before it ran. */
export function checkTitle(check: Pick<MailCheck, "id" | "ok">): string {
  const titles = CHECK_TITLES[check.id];
  return check.ok === true ? titles.ok : check.ok === false ? titles.failed : titles.waiting;
}

/** The three checks before any test: nothing ran yet. */
export const UNTESTED: MailCheck[] = (["sign_in", "inbox", "send"] as const).map((id) => ({ id, ok: null, detail: null, problem: null }));

/** The checks a failed Connect answered with (`400`, `reason` and `checks` beside `code` and `message`), or null. */
export function checksFromError(error: unknown): MailCheckResult | null {
  if (!isApiError(error)) return null;
  const checks = (error.body as { error?: { checks?: unknown } } | undefined)?.error?.checks;
  return Array.isArray(checks) ? { ok: false, checks: checks as MailCheck[] } : null;
}

/** The panel's verdict: "All good", or the failed step's problem in plain words. */
export function verdict(result: MailCheckResult | null): { tone: "success" | "destructive" | "muted"; text: string } {
  if (!result) return { tone: "muted", text: "Not tested yet" };
  if (result.ok) return { tone: "success", text: "All good" };
  const failed = result.checks.find((check) => check.ok === false);
  return { tone: "destructive", text: failed?.problem ?? "A check failed" };
}

// The settings lookup ----------------------------------------------------------------------------

/** The mailbox's domain, for a lookup; null until the address is whole. */
export function lookupDomain(email: string): string | null {
  const match = /^[^\s@]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(email.trim());
  return match ? match[1]!.toLowerCase() : null;
}

/** The form with what the lookup found: the incoming server, and the sending one when it isn't the guess. */
export function applyLookup(draft: ImapDraft, lookup: MailLookup): ImapDraft {
  if (!lookup.imap) return draft;
  const next: ImapDraft = { ...draft, host: lookup.imap.host, port: String(lookup.imap.port), security: lookup.imap.security };
  const smtp = lookup.smtp;
  const guess = { host: guessSmtpHost(lookup.imap.host), port: DEFAULT_PORTS.tls.smtp, security: "tls" as MailSecurity };
  next.smtp = smtp && (smtp.host !== guess.host || smtp.port !== guess.port || smtp.security !== guess.security) ? { host: smtp.host, port: String(smtp.port), security: smtp.security } : null;
  return next;
}

const SOURCE_WORDS: Record<NonNullable<MailLookup["source"]>, string> = {
  preset: "Otterflo’s list",
  ispdb: "Thunderbird’s list",
  srv: "the domain’s DNS",
  mx: "the domain’s mail servers",
  autoconfig: "the provider’s own settings",
  guess: "a guess, so test it",
};

/** A provider's name from its id, for "Connect Gmail instead": `gmail` → Gmail. */
export function insteadName(provider: string): string {
  return provider
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * The line under the address after a lookup: what it filled in and from where, or the provider
 * to connect instead (only when the connect service offers its sign-in here: `useProvider`), or
 * that it found nothing or takes no password (the lookup's own words). `help` is where to make an
 * app password.
 */
export function lookupLine(lookup: MailLookup): { tone: "found" | "instead" | "none"; text: string; help: string | null; appPassword: boolean } {
  const appPassword = lookup.auth.kind === "app_password";
  const help = appPassword ? lookup.auth.helpUrl : null;
  if (lookup.route === "use_oauth" && lookup.useProvider) {
    const name = insteadName(lookup.useProvider);
    return { tone: "instead", text: `${lookup.provider ?? name} mailboxes connect with their own sign-in. Connect ${name} instead.`, help: null, appPassword: false };
  }
  if (lookup.route === "imap" && lookup.imap) {
    const from = lookup.source ? (lookup.source === "preset" && lookup.from === "cloud" ? "Otterflo Cloud’s list" : SOURCE_WORDS[lookup.source]) : "a lookup";
    return { tone: "found", text: lookup.provider ? `Filled in ${lookup.provider}’s settings, from ${from}` : `Filled in from ${from}`, help, appPassword };
  }
  const domain = lookupDomain(lookup.email) ?? "this address";
  const why = lookup.provider && lookup.auth.steps[0] ? lookup.auth.steps[0] : `No settings found for ${domain}. Your mail provider’s help pages list its IMAP server.`;
  return { tone: "none", text: why, help: null, appPassword: false };
}
