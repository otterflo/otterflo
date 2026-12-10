/*
 * What Settings › Otterflo Cloud says (W126 to W135b), as plain functions: each service's words,
 * this month's usage, the link's header line, the banners and where they show, how a link ends,
 * a pasted key's errors, what unlinking stops, and the storage key's versions.
 * contracts/cloud-services.md has the fields.
 */
import { isApiError } from "@/lib/http/errors";
import { plural } from "@/features/chats/format";
import type { CloudLimit, CloudLink, CloudServiceName, CloudServiceView, CloudUses, LinkRequest, StorageKey } from "./types";

// Dates ------------------------------------------------------------------------------------------

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Nov 28" (UTC, as the cloud's months are). */
export function shortDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : DAY.format(date);
}

/** "10:42", in the viewer's time. */
export function clockTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : TIME.format(date);
}

/** The first day of the next month after a `2026-11` month, or after now: "Dec 1". */
export function resetsOn(month: string | null | undefined, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month ?? "");
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const index = match ? Number(match[2]) - 1 : now.getUTCMonth();
  return DAY.format(new Date(Date.UTC(year, index + 1, 1)));
}

/** "November": the month a reset date ends (the day before it). */
export function monthBefore(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const base = Number.isNaN(date.getTime()) ? now : new Date(date.getTime() - 86_400_000);
  return MONTH.format(base);
}

/** "2 min ago", "Now". */
export function minutesAgo(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : shortDay(iso);
}

// Numbers ----------------------------------------------------------------------------------------

/** "212 GB", "2.3 GB", "640 MB", "12 KB" (decimal, as the cloud meters). */
export function bytesLabel(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} bytes`;
  const shown = value >= 100 || Number.isInteger(value) ? Math.round(value).toString() : value.toFixed(1).replace(/\.0$/, "");
  return `${shown} ${units[unit]}`;
}

/** "4.1M", "820K", "950". */
export function compactCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}K`;
  return String(Math.max(0, Math.round(count)));
}

/** The share of an allowance used, 0 to 100, or null without a limit. */
export function percentUsed(allowance: { used: number; limit: number | null } | null | undefined): number | null {
  if (!allowance || !allowance.limit || allowance.limit <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((allowance.used / allowance.limit) * 100)));
}

// The link ---------------------------------------------------------------------------------------

/** Whether the server has a live link: anything but none and a revoke. */
export function isLinked(link: Pick<CloudLink, "status"> | null | undefined): boolean {
  return !!link && link.status !== "none" && link.status !== "revoked";
}

/** "Team plan". */
export function planLabel(plan: { name: string } | null | undefined): string | null {
  if (!plan?.name) return null;
  return /\bplan$/i.test(plan.name) ? plan.name : `${plan.name} plan`;
}

/** The status word after the account's name (W129): "Linked", or what is wrong. */
export function statusWord(link: Pick<CloudLink, "status">): { text: string; tone: "success" | "warning" | "destructive" | "muted" } {
  switch (link.status) {
    case "linked":
      return { text: "Linked", tone: "success" };
    case "unreachable":
      return { text: "Can’t reach it", tone: "warning" };
    case "upgrade_required":
      return { text: "Paused", tone: "warning" };
    case "key_refused":
      return { text: "Key refused", tone: "destructive" };
    case "revoked":
      return { text: "Unlinked", tone: "destructive" };
    default:
      return { text: "Not linked", tone: "muted" };
  }
}

/** W129's line under the account: "Linked by Alex Morgan on Nov 28 · the Otterflo account pays for what this server uses". */
export function linkedLine(link: Pick<CloudLink, "linkedBy" | "linkedAt" | "key">): string {
  const who = link.key?.source === "environment" || !link.linkedBy ? "Linked by this server’s settings" : `Linked by ${link.linkedBy.name || "a server admin"}${link.linkedAt ? ` on ${shortDay(link.linkedAt)}` : ""}`;
  return `${who} · the Otterflo account pays for what this server uses`;
}

/** W130's line for members: "By Alex Morgan on Nov 28 · server admins manage it". */
export function memberLine(link: Pick<CloudLink, "linkedBy" | "linkedAt">): string {
  const who = link.linkedBy ? `By ${link.linkedBy.name || "a server admin"}${link.linkedAt ? ` on ${shortDay(link.linkedAt)}` : ""}` : "By this server’s settings";
  return `${who} · server admins manage it`;
}

export const KEY_SOURCE_LABEL: Record<"link" | "pasted" | "environment", string> = { link: "From sign-in", pasted: "Pasted", environment: "From settings" };

/** A key's last 4, the way W129's strip shows it: "ofck_…7Q2m". */
export function keyShown(last4: string): string {
  return `ofck_…${last4}`;
}

// Services ---------------------------------------------------------------------------------------

export const SERVICE_NAMES: Record<CloudServiceName, string> = { plugins: "Plugins", models: "Models", github: "GitHub", storage: "Storage" };

/** W126's table: what each service is, what the server uses without it, and what goes to the cloud. */
export const SERVICE_ABOUT: Record<CloudServiceName, { line: string; without: string; sends: Array<{ icon: "folder" | "arrows" | "chat" | "branch" | "lock"; text: string }>; neverStored: boolean }> = {
  plugins: {
    line: "Notion and more, through Otterflo’s own apps",
    without: "IMAP email, GitHub and databases",
    sends: [
      { icon: "folder", text: "Workspace names" },
      { icon: "arrows", text: "Each call and its input" },
    ],
    neverStored: false,
  },
  models: {
    line: "Models included in your plan, for workspaces with no key of their own, and web search for agents",
    without: "Each workspace’s own model keys",
    sends: [
      { icon: "chat", text: "Prompts, passed through" },
      { icon: "arrows", text: "Web searches and pages, passed through" },
    ],
    neverStored: true,
  },
  github: {
    line: "Otterflo’s GitHub App, nothing to register",
    without: "A GitHub App you register",
    sends: [{ icon: "branch", text: "Git traffic, passed through" }],
    neverStored: true,
  },
  storage: {
    line: "Room for your files, with no bucket to run",
    without: "Your own bucket: a folder, S3, R2 or B2",
    sends: [{ icon: "lock", text: "Files, encrypted on this server first" }],
    neverStored: false,
  },
};

/** What W129's Services card says under a service's name, and in which tone (W131's "One service's state"). */
export function serviceLine(
  service: CloudServiceName,
  view: CloudServiceView,
  context: { githubLogins?: string[]; resetsAt?: string | null } = {},
): { text: string; tone: "muted" | "warning" } {
  const until = context.resetsAt ? ` until ${shortDay(context.resetsAt)}` : "";
  switch (view.state) {
    case "not_approved":
      return { text: "Not approved for this key yet", tone: "muted" };
    case "off":
      return {
        text: {
          plugins: "Off · app accounts can’t be used; IMAP, GitHub and databases work",
          models: "Off · workspaces use model keys of their own",
          github: "Off · GitHub uses this server’s own App, if it has one",
          storage: "Off · files stay in this server’s own bucket",
        }[service],
        tone: "muted",
      };
    case "plan_limit":
      return {
        text: { plugins: `Plugin calls used up${until}`, models: `Allowance used up${until}`, github: `Plan limit reached${until}`, storage: "Storage used up · new files wait" }[service],
        tone: "warning",
      };
    case "unavailable":
      return {
        text: {
          plugins: "Unavailable right now · app calls wait",
          models: "Unavailable right now · cloud runs wait",
          github: "Unavailable right now · pushes wait",
          storage: "Unavailable right now · files not on your devices wait",
        }[service],
        tone: "warning",
      };
    default:
      break;
  }
  switch (service) {
    case "plugins":
      return { text: "Notion and more connect through Otterflo’s apps", tone: "muted" };
    case "models":
      return { text: "For workspaces with no model key of their own", tone: "muted" };
    case "github": {
      const logins = context.githubLogins ?? [];
      return { text: logins.length ? `Otterflo’s GitHub App, on ${logins.map((login) => `github.com/${login}`).join(", ")}` : "Otterflo’s GitHub App, nothing to register", tone: "muted" };
    }
    case "storage":
      return { text: view.inUse ? "Holds this server’s files, encrypted here first" : "Room for your files, encrypted here first", tone: "muted" };
  }
}

/** This month's figure for a service: "1,284" "calls"; "62%" "of the allowance · 4.1M tokens"; "2.3 GB" "git traffic"; "212 GB" "stored". */
export function usageFigure(service: CloudServiceName, usage: CloudLink["usage"]): { value: string; unit: string; percent: number | null } | null {
  if (!usage) return null;
  switch (service) {
    case "plugins":
      return { value: usage.plugins.calls.toLocaleString("en-US"), unit: usage.plugins.calls === 1 ? "call" : "calls", percent: null };
    case "models": {
      const tokens = usage.models.inputTokens + usage.models.outputTokens;
      const percent = percentUsed(usage.models.allowance);
      if (percent === null) return { value: compactCount(tokens), unit: "tokens", percent: null };
      return { value: `${percent}%`, unit: `of the allowance · ${compactCount(tokens)} tokens`, percent };
    }
    case "github":
      return { value: bytesLabel(usage.github.gitBytes), unit: "git traffic", percent: null };
    case "storage":
      return { value: bytesLabel(usage.storage.bytes), unit: "stored", percent: null };
  }
}

/** The storage switch is locked while the server keeps its files in Otterflo Cloud storage (default 4). */
export function switchLocked(service: CloudServiceName, view: CloudServiceView): boolean {
  return service === "storage" && view.on && !!view.inUse;
}

// Banners (W131, W135b) --------------------------------------------------------------------------

export type BannerTone = "destructive" | "warning" | "plain";

export type BannerAction =
  | { kind: "link" }
  | { kind: "paste" }
  | { kind: "check" }
  | { kind: "plan"; primary: boolean }
  | { kind: "update" }
  | { kind: "backup" };

export interface Banner {
  id: string;
  tone: BannerTone;
  icon: "unlink" | "key" | "wifi-off" | "progress" | "alert" | "upgrade" | "key-warning" | "alert-red";
  title: string;
  line: string;
  actions: BannerAction[];
  /** Shown on Plugins and Models too, to server admins ("everywhere"). */
  everywhere: boolean;
}

const METER_WORDS: Record<string, { warning: string; reached: string; stops: string }> = {
  plugins: { warning: "plugin calls are used", reached: "plugin calls", stops: "New app calls stop until {reset}. Results already made stay readable." },
  models: { warning: "model allowance is used", reached: "model allowance", stops: "Runs on Otterflo Cloud models stop until {reset}. Workspaces with a model key of their own keep working." },
  github: { warning: "GitHub allowance is used", reached: "GitHub allowance", stops: "Pushes through Otterflo’s App wait until {reset}." },
  storage: { warning: "storage is used", reached: "storage", stops: "New files can’t be saved until there’s room. Reading and deleting still work." },
};

function limitBanner(limit: CloudLimit): Banner {
  const words = METER_WORDS[limit.service] ?? { warning: `${limit.meter.replace(/_/g, " ")} is used`, reached: limit.meter.replace(/_/g, " "), stops: "New use waits until {reset}." };
  const reset = shortDay(limit.resetsAt);
  if (limit.state === "warning") {
    const line =
      limit.service === "models"
        ? `It resets ${reset}. Workspaces with a model key of their own aren’t affected.`
        : limit.service === "storage"
          ? "A bigger plan on app.otterflo.com gives it more room."
          : `It resets ${reset}.`;
    return {
      id: `limit-warning-${limit.service}-${limit.meter}`,
      tone: "plain",
      icon: "progress",
      title: limit.service === "storage" ? "80% of the plan’s storage is used" : `80% of this month’s ${words.warning}`,
      line,
      actions: [{ kind: "plan", primary: false }],
      everywhere: false,
    };
  }
  return {
    id: `limit-reached-${limit.service}-${limit.meter}`,
    tone: "warning",
    icon: "alert",
    title: limit.service === "storage" ? "This server’s plan has used its storage" : `This server’s plan has used its ${words.reached} for ${monthBefore(limit.resetsAt)}`,
    line: words.stops.replace("{reset}", reset),
    actions: [{ kind: "plan", primary: true }],
    everywhere: true,
  };
}

/**
 * The banners that apply, in order: the link's own state, plan limits, then the storage key's.
 * `storageKey` is read only by server admins with storage on; its error (the key file missing) is
 * W135b's "wrong key file".
 */
export function cloudBanners(link: CloudLink | null | undefined, storage?: { key?: StorageKey | null; keyMissing?: boolean } | null): Banner[] {
  if (!link || link.mode !== "self_hosted") return [];
  const out: Banner[] = [];
  if (link.status === "revoked") {
    const at = link.statusAt ? new Date(link.statusAt) : null;
    const readable = at ? shortDay(new Date(at.getTime() + 30 * 86_400_000).toISOString()) : null;
    out.push({
      id: "revoked",
      tone: "destructive",
      icon: "unlink",
      title: `Unlinked from Otterflo Cloud${link.statusReason === "account" ? " by the account" : ""}${at ? ` on ${shortDay(link.statusAt)}` : ""}`,
      line: `App accounts through it are disconnected.${readable ? ` Stored files stay readable until ${readable}.` : ""}`,
      actions: [{ kind: "link" }],
      everywhere: true,
    });
  } else if (link.status === "key_refused") {
    out.push({
      id: "key-refused",
      tone: "destructive",
      icon: "key",
      title: "Otterflo Cloud doesn’t accept this server’s key",
      line: "Cloud services are paused. Link again to get a new key.",
      actions: [{ kind: "paste" }, { kind: "link" }],
      everywhere: true,
    });
  } else if (link.status === "unreachable") {
    const since = clockTime(link.statusAt);
    out.push({
      id: "unreachable",
      tone: "warning",
      icon: "wifi-off",
      title: `Can’t reach Otterflo Cloud${since ? ` since ${since}` : ""}`,
      line: "App calls and cloud models wait. Files, IMAP email and your own models keep working.",
      actions: [{ kind: "check" }],
      everywhere: false,
    });
  } else if (link.status === "upgrade_required") {
    out.push({
      id: "upgrade",
      tone: "warning",
      icon: "upgrade",
      title: "Otterflo Cloud needs a newer Otterflo on this server",
      line: "Cloud services are paused until the server is updated.",
      actions: [{ kind: "update" }],
      everywhere: true,
    });
  }
  if (isLinked(link)) {
    const now = Date.now();
    for (const limit of link.limits) {
      if (new Date(limit.resetsAt).getTime() <= now) continue;
      out.push(limitBanner(limit));
    }
  }
  if (storage?.keyMissing) {
    out.push({
      id: "storage-key-wrong",
      tone: "destructive",
      icon: "alert-red",
      title: "The storage key doesn’t open what’s stored",
      line: "Is STORAGE_ENCRYPTION_KEY_FILE the file this server used? File content can’t open until it is.",
      actions: [],
      everywhere: true,
    });
  } else if (storage?.key?.needsBackup) {
    out.push({
      id: "storage-key-backup",
      tone: "warning",
      icon: "key-warning",
      title: "The storage key has no backup yet",
      line: "If this server is lost, so are its files.",
      actions: [{ kind: "backup" }],
      everywhere: true,
    });
  }
  return out;
}

/** Whether the storage key is worth reading for the banners: a server admin, with cloud storage on or in use. */
export function wantsStorageKey(link: CloudLink | null | undefined): boolean {
  return !!link && link.canManage && link.mode === "self_hosted" && (link.services.storage.on || !!link.services.storage.inUse);
}

/** The storage key's route answers 409 when encryption is on and the key file is missing. */
export function storageKeyMissing(error: unknown): boolean {
  return isApiError(error, "conflict");
}

// How a link ends (W127) -------------------------------------------------------------------------

export interface LinkEnding {
  title: string;
  line: string;
  /** Try again (a new link request) or Link again; null for none. */
  action: "Try again" | "Link again" | null;
}

/** W127's "Other endings": the dialog says so, and nothing is kept. */
export function linkEnding(request: Pick<LinkRequest, "status" | "reason">, adminName?: string): LinkEnding {
  if (request.status === "expired" || request.reason === "expired") return { title: "Expired", line: "It waited 30 minutes, so nothing was kept.", action: "Link again" };
  switch (request.reason) {
    case "access_denied":
      return { title: "Not linked", line: "You canceled at app.otterflo.com. Nothing was kept.", action: "Try again" };
    case "plan_required":
      return { title: "Not linked", line: "Pick a plan at app.otterflo.com first. Nothing was kept.", action: "Try again" };
    case "server_limit":
      return { title: "Not linked", line: "This account has as many linked servers as it may. Unlink one on app.otterflo.com first.", action: "Try again" };
    case "wrong_person":
      return { title: "Not linked yet", line: `It came back to someone else. ${adminName ? `${adminName} finishes it, signed in here.` : "The server admin who started it finishes it here."}`, action: null };
    case "unreachable":
      return { title: "Not linked", line: "Otterflo Cloud couldn’t be reached from this server. Nothing was kept.", action: "Try again" };
    case "invalid_grant":
      return { title: "Not linked", line: "Otterflo Cloud didn’t confirm the link. Nothing was kept.", action: "Try again" };
    default:
      return { title: "Not linked", line: "Something went wrong, so nothing was kept.", action: "Try again" };
  }
}

// A pasted key (W128) ----------------------------------------------------------------------------

/** "ofck_live_••••7Q2m": a whole key, masked but its kind and last 4. */
export function maskKey(key: string): string {
  const match = /^(ofck_[a-z]+_)(.+)$/.exec(key.trim());
  if (!match || match[2]!.length <= 4) return key;
  const rest = match[2]!;
  return `${match[1]}${"•".repeat(Math.min(30, rest.length - 4))}${rest.slice(-4)}`;
}

/** A key pasted whole: the field shows it masked. */
export function looksLikeKey(value: string): boolean {
  return /^ofck_[a-z]+_[A-Za-z0-9_]{8,}$/.test(value.trim());
}

/** The line under the field when the key isn't kept (W128's "When it fails"). */
export function pasteProblem(error: unknown): { text: string; tone: "destructive" | "warning" } {
  if (isApiError(error, "server_mismatch")) return { text: "Another server already uses this key. Make a new key for this one.", tone: "destructive" };
  if (isApiError(error) && (error.status === 503 || error.status === 0)) {
    return { text: "Can’t reach Otterflo Cloud from this server. Check that it can reach cloud.otterflo.com, then try again.", tone: "warning" };
  }
  if (isApiError(error, "invalid")) {
    const body = error.body as { error?: { reason?: string } } | undefined;
    if (body?.error?.reason) return { text: "Otterflo Cloud didn’t accept this key. Check it, or make a new one.", tone: "destructive" };
    return { text: error.message, tone: "destructive" };
  }
  return { text: error instanceof Error ? error.message : "The key wasn’t kept. Try again.", tone: "destructive" };
}

// What unlinking stops (W129b) -------------------------------------------------------------------

export interface StopRow {
  service: "plugins" | "models" | "github";
  title: string;
  line: string;
}

/** "Notion, Email (IMAP) and the rest", "Notion and Email (IMAP)", "Notion". */
function providerList(names: readonly string[], total: number): string {
  if (!names.length) return "each provider";
  if (names.length === 1) return total > 1 ? `${names[0]} and the rest` : names[0]!;
  if (names.length === 2 && total <= 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, 2).join(", ")} and the rest`;
}

/** The rows of "What stops": accounts through the cloud, runs on its models, GitHub through its App. */
export function stopRows(link: CloudLink, uses: CloudUses | null | undefined): StopRow[] {
  const rows: StopRow[] = [];
  const plugins = link.services.plugins;
  if (uses ? uses.accounts > 0 : plugins.on) {
    const accounts = uses?.accounts ?? 0;
    const routines = uses?.routines ?? 0;
    rows.push({
      service: "plugins",
      title: uses ? `${plural(accounts, "app account disconnects", "app accounts disconnect")}` : "App accounts disconnect",
      line: `Revoked at ${providerList(uses?.providers ?? [], uses?.providers.length ?? 0)} within the hour.${routines ? ` ${plural(routines, "routine pauses", "routines pause")}.` : ""}`,
    });
  }
  if (link.services.models.on) {
    const workspaces = uses?.workspacesOnCloudModels ?? 0;
    rows.push({
      service: "models",
      title: "Runs on Otterflo Cloud models stop",
      line: `At their next model call.${workspaces === 1 ? " 1 workspace has no model key of its own." : workspaces > 1 ? ` ${workspaces} workspaces have no model key of their own.` : ""}`,
    });
  }
  if (link.services.github.on && (!uses || uses.github.workspaces > 0)) {
    rows.push({
      service: "github",
      title: "GitHub through Otterflo’s App is forgotten",
      line: "Repo folders stay in Files, marked disconnected, until you set up GitHub again.",
    });
  }
  return rows;
}

// The storage key (W135a) ------------------------------------------------------------------------

/** "New files, and those written since Nov 20" / "Files written before Nov 20" for each version, newest first. */
export function versionLines(versions: StorageKey["versions"]): Array<{ version: number; current: boolean; made: string; opens: string }> {
  return versions.map((version, index) => {
    const newer = versions[index - 1];
    const made = shortDay(version.madeAt);
    if (version.current) return { version: version.version, current: true, made, opens: versions.length > 1 ? `New files, and those written since ${made}` : "Every file" };
    return { version: version.version, current: false, made, opens: newer ? `Files written before ${shortDay(newer.madeAt)}` : "Older files" };
  });
}

/** W135a's line under "Storage key". */
export function keptLine(key: StorageKey): string {
  if (key.kept && !key.needsBackup) return `Only this server holds it. ${key.kept.by.name || "A server admin"} confirmed a copy outside the server on ${shortDay(key.kept.at)}.`;
  return "Only this server holds it. Nobody has confirmed a copy outside the server yet.";
}

/** The storage key's current version: "v2". */
export function currentVersion(key: StorageKey): number | null {
  return key.versions.find((version) => version.current)?.version ?? key.versions[0]?.version ?? null;
}
