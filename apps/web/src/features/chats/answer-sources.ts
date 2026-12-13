import { stepKind } from "@otterflo/agent-registry/step-names";
import { baseName } from "./format";
import type { RunState, StepView } from "./run-state";

/*
 * What a run used, for the sources chip under its answer (First Light, "Conversation": "2
 * sources ›" with small logos): the plugins it called, the data sources it queried, the web pages
 * it read and its web searches, and the workspace files it read. Only steps that worked and that
 * the reader sees count; the files it changed are not sources (they wait in the review card or
 * show as chips). Plain data from the run's state, so it is tested without a browser.
 */

export type AnswerSourceKind = "plugin" | "database" | "web" | "search" | "file";

export interface AnswerSource {
  /** One per thing: a plugin by provider, a data source by id, a page by address, a file by path. */
  key: string;
  kind: AnswerSourceKind;
  /** "Shopify", "Larkspur", "youtube.com", "Web search", "brand.md". */
  name: string;
  /** A plugin's provider, for its logo: "shopify". */
  provider?: string;
  /** A data source's id, to open its page. */
  sourceId?: string;
  /** A web page's address. */
  url?: string;
  /** A workspace file's path. */
  path?: string;
}

/** What each kind is called in the list. */
export const SOURCE_KIND_LABELS: Record<AnswerSourceKind, string> = {
  plugin: "Plugin",
  database: "Data source",
  web: "Web page",
  search: "Web search",
  file: "File",
};

/** The kinds in the order the list shows them: plugins and data sources first, as the board's logos. */
const ORDER: readonly AnswerSourceKind[] = ["plugin", "database", "web", "search", "file"];

/** Where an agent's own tools come from: anything else is an app's server. */
const OWN_SERVERS = new Set(["sandbox", "agent", "opencode", "otterflo", ""]);

/** Providers whose names aren't their keys in title case. */
const NAMES: Record<string, string> = { github: "GitHub", imap: "Email", "google-gmail": "Gmail", "google-drive": "Google Drive", drive: "Google Drive", hubspot: "HubSpot" };

/** A provider's name, from the catalog's names when given: "shopify" → "Shopify". */
export function providerName(provider: string, names?: ReadonlyMap<string, string>): string {
  const known = names?.get(provider) ?? NAMES[provider];
  if (known) return known;
  return provider
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** The page a fetch step read, when its input says: an http or https address. */
function pageOf(step: StepView): URL | null {
  const value = str(step.input?.url);
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** A page as people read its address: "youtube.com/watch?v=acme1", without www. or a closing slash. */
function pageName(page: URL): string {
  return `${page.hostname.replace(/^www\./, "")}${page.pathname}${page.search}`.replace(/\/$/, "");
}

/** The provider an app step went to: run_plugin_api's API (`shopify.orders.list`), or an app's own server. */
function providerOf(step: StepView, kind: string): string | null {
  if (kind === "app") {
    // get_plugin_result reads a call's result again: the call named the provider already.
    if (!step.tool.name.endsWith("run_plugin_api")) return null;
    const api = str(step.input?.api);
    return api ? (api.split(".")[0] ?? null) : null;
  }
  const [lead, server] = kind.split(":");
  if ((lead === "other" || lead === "send" || lead === "appsearch") && server !== undefined && !OWN_SERVERS.has(server)) return server.toLowerCase();
  return null;
}

/** Everything the run used that the reader may see, each once, plugins first. */
export function runSources(state: RunState, names?: ReadonlyMap<string, string>): AnswerSource[] {
  const found = new Map<string, AnswerSource>();
  const add = (source: AnswerSource) => {
    if (!found.has(source.key)) found.set(source.key, source);
  };
  const changed = new Set(state.changedFiles);
  for (const block of state.blocks) {
    if (block.kind !== "steps") continue;
    for (const step of block.steps) {
      if (step.hidden !== undefined || step.status !== "ok") continue;
      const kind = stepKind(step.tool);
      if (kind === "query" || kind === "source") {
        const source = step.answer?.source ?? null;
        const named = source?.name ?? str(step.input?.source);
        if (named) add({ key: `database:${source?.id ?? named}`, kind: "database", name: named, ...(source ? { sourceId: source.id } : {}) });
        continue;
      }
      if (kind === "websearch") {
        add({ key: "search", kind: "search", name: "Web search" });
        continue;
      }
      if (kind === "webfetch") {
        const page = pageOf(step);
        if (page) add({ key: `web:${page.href}`, kind: "web", name: pageName(page), url: page.href });
        continue;
      }
      if (kind === "read" || kind === "copy_in") {
        for (const path of step.paths ?? []) {
          if (!changed.has(path)) add({ key: `file:${path}`, kind: "file", name: baseName(path), path });
        }
        continue;
      }
      const provider = providerOf(step, kind);
      if (provider) add({ key: `plugin:${provider}`, kind: "plugin", name: providerName(provider, names), provider });
    }
  }
  return [...found.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** "1 source", "4 sources". */
export function sourcesLabel(count: number): string {
  return count === 1 ? "1 source" : `${count} sources`;
}

/** The chip's logos: up to `max` of the sources, one per look (a plugin's own, a database, the web, a file). */
export function logoSources(sources: readonly AnswerSource[], max = 3): AnswerSource[] {
  const looks = new Set<string>();
  const shown: AnswerSource[] = [];
  for (const source of sources) {
    const look = source.kind === "plugin" ? `plugin:${source.provider}` : source.kind === "search" ? "web" : source.kind;
    if (looks.has(look)) continue;
    looks.add(look);
    shown.push(source);
    if (shown.length === max) break;
  }
  return shown;
}
