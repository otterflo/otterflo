/** "Finish setting up" on Home: what is left for the people who run a new company's workspace, from what is there now. */
import { connectAction } from "@/features/plugins/format";
import type { CatalogEntry, PluginCatalog } from "@/features/plugins/types";
import type { Member, WorkspaceRole } from "@/lib/api/types";
import { pageName } from "./lookup";
import type { OnboardingState } from "./types";

export type SetupItem =
  /** Setup was left before its last step: that is where it goes on. */
  | { key: "folders"; title: string; done: false }
  | { key: "tools"; title: string; done: boolean; apps: CatalogEntry[] }
  | { key: "people"; title: string; done: boolean; people: Array<Pick<Member, "name" | "image">> }
  | { key: "files"; title: string; done: boolean }
  /** An agent reads the website and writes what the company does. It couldn't without a model, and nobody asked it since. */
  | { key: "company"; title: string; done: false };

export interface SetupFacts {
  role: WorkspaceRole;
  /** The person reading. */
  me: string;
  /** Null in a workspace that was made without a setup. */
  setup: OnboardingState | null;
  /** Whether the setup page would go on with this one: only the person who started it can. */
  resumes: boolean;
  /** Null when it can't be read. */
  catalog: PluginCatalog | null;
  /** Null when they can't be read, and so for the invitations. */
  members: readonly Member[] | null;
  /** The open ones. */
  invitations: ReadonlyArray<{ email: string }> | null;
  /** Somebody added a file since setup. */
  brought: boolean;
}

/** What most companies use, after what was seen on their own website. */
const USUAL = ["github", "slack", "gmail", "hubspot"];
const LOGOS = 4;
const FACES = 5;

export function setupItems({ role, me, setup, resumes, catalog, members, invitations, brought }: SetupFacts): SetupItem[] {
  const items: SetupItem[] = [];
  if (resumes && setup && !setup.finishedAt && ["company", "teams", "people"].includes(setup.step)) items.push({ key: "folders", title: "Choose your team folders and people", done: false });

  const entries = catalog?.entries ?? [];
  const connected = entries.some((entry) => entry.connected > 0);
  const offered = entries.filter((entry) => entry.connected === 0 && entry.allowed !== false && connectAction(entry, role) !== null);
  const seen = setup?.company.tools.map(({ id }) => id) ?? [];
  const order = [...new Set([...seen, ...USUAL, ...offered.map(({ provider }) => provider)])];
  const apps = order.flatMap((provider) => offered.find((entry) => entry.provider === provider) ?? []).slice(0, LOGOS);
  if (connected || apps.length > 0) items.push({ key: "tools", title: "Connect the tools you use", done: connected, apps });

  const others = (members ?? []).filter(({ userId }) => userId !== me).map(({ name, image }) => ({ name, image }));
  const people = [...others, ...(invitations ?? []).map(({ email }) => ({ name: email, image: null }))];
  // Never "to do" when it only can't be seen that it is done.
  if (people.length > 0 || (members && invitations)) items.push({ key: "people", title: "Invite your team", done: people.length > 0, people: people.slice(0, FACES) });

  items.push({ key: "files", title: "Bring in your files", done: brought });

  if (setup?.company.website && setup.model.usable && setup.knowledge.status === "not_started")
    items.push({ key: "company", title: `Write our company page from ${pageName(setup.company.website)}`, done: false });
  return items;
}
