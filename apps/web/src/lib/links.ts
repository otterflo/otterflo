/*
 * Every address in the web app (contracts/web-addresses.md), in one place: the readable slugs,
 * the route templates screens navigate to, the absolute links people copy, and where old links
 * without `/w/` go. A copied link, a search result, a ⌘K entry and the API's emails
 * (apps/api/src/common/lib/app-links.ts, the same slugs) all agree.
 *
 * Workspace pages live under `/w/$workspace`. A target (`at.chat(chat)`) is a route template and
 * its params; navigating to one from a workspace page keeps that page's workspace (TanStack Router
 * fills in params the target leaves out from the current address). Outside a workspace, and for
 * links that leave the app, `pathIn` and `urlIn` put a workspace's slug in.
 */

/** The workspace part of every workspace page. */
export const WORKSPACE = "/w/$workspace";

// Readable slugs ----------------------------------------------------------------------------

/** The longest readable part of an address. */
export const MAX_SLUG = 60;

/**
 * "Café Acme!" → "cafe-acme": accents dropped, lowercase, a dash for each run of other
 * characters, at most 60 characters. Empty when nothing readable is left.
 */
export function readableSlug(text: string | null | undefined): string {
  return (text ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/, "");
}

const UUID = /^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/i;

/** A UUID without its dashes: 32 lowercase hex digits. Anything else is left as it is. */
export function compactId(id: string): string {
  return UUID.test(id) ? id.replace(/-/g, "").toLowerCase() : id;
}

/** 32 hex digits (or a UUID) as a UUID with dashes; null for anything else. */
export function expandId(value: string): string | null {
  const match = UUID.exec(value);
  return match ? match.slice(1, 6).join("-").toLowerCase() : null;
}

/** "Launch plan", id → "launch-plan-4f0e…"; the id alone when the text leaves nothing. */
export function slugWithId(text: string | null | undefined, id: string): string {
  const slug = readableSlug(text);
  const compact = compactId(id);
  return slug ? `${slug}-${compact}` : compact;
}

/**
 * The id in an address part: its last 32 hex digits ("launch-plan-4f0e…" → the UUID), or a whole
 * UUID with dashes (old links). Null when there is none. The readable part is never read.
 */
export function idFromSlug(part: string | null | undefined): string | null {
  if (!part) return null;
  const whole = expandId(part);
  if (whole) return whole;
  const match = /(?:^|-)([0-9a-f]{32})$/i.exec(part);
  return match ? expandId(match[1]!) : null;
}

/** A file's readable text: its name without a final `.md` ("Launch plan.md" → "Launch plan"). */
export function fileSlugText(name: string): string {
  return name.replace(/\.md$/i, "");
}

/** A design's readable text: its folder's name without a legacy `.design` ending. */
export function designSlugText(name: string): string {
  return name.replace(/\.design$/i, "");
}

// Address parts -------------------------------------------------------------------------------

/** What a link needs of each item. Names are the ones the reader sees: they may see the item. */
export interface FileRef {
  id: string;
  name?: string | null;
}
export interface ChatRef {
  id: string;
  title?: string | null;
}
export interface TaskRef {
  /** The readable ID, `MKT-12`. */
  id: string;
  title?: string | null;
}
export interface NamedRef {
  id: string;
  name?: string | null;
}

export const fileParam = (file: FileRef) => slugWithId(file.name ? fileSlugText(file.name) : "", file.id);
export const designParam = (design: FileRef) => slugWithId(design.name ? designSlugText(design.name) : "", design.id);
export const chatParam = (chat: ChatRef) => slugWithId(chat.title, chat.id);
export const namedParam = (item: NamedRef) => slugWithId(item.name, item.id);
/** A task's title part, or undefined when the title leaves nothing. */
export const taskTitleParam = (task: TaskRef) => readableSlug(task.title) || undefined;

// Targets -------------------------------------------------------------------------------------

/** A page in the current workspace: a route template and its params, for navigate() and <Link>. */
export interface Target {
  to: string;
  params?: Record<string, string>;
}

/** Settings pages (`/w/{ws}/settings/{page}`). */
export type SettingsPage =
  | "account"
  // Look: light or dark, and "More detail": features/settings/look-page.tsx.
  | "look"
  // Connected accounts: the person's own GitHub sign-in (contracts/github-accounts.md, "Web"): features/settings.
  | "connected-accounts"
  | "workspace"
  | "members"
  | "teams"
  | "api-keys"
  // Settings › Plugins: the owner parts (contracts/plugins.md, "Settings › Plugins"). Its other pages moved to the Plugins activity.
  | "plugins"
  // Settings › Secrets (W117a–c, contracts/secrets.md).
  | "secrets"
  | "models"
  | "runners"
  | "runners/new"
  | "agent-rules"
  // Agent instructions (contracts/agents-anywhere.md, "Instructions"): features/instructions.
  | "agents"
  // Settings › Memory (contracts/memory.md, "Settings › Memory"): features/memory.
  | "memory"
  // Settings › Skills (contracts/skills.md, "Settings › Skills"): features/skills.
  | "skills"
  // Where runs go (contracts/run-locations.md): the person's run order, and the workspace's bounds.
  | "runs"
  // A person's cloud machine (contracts/agent-runs.md): features/machines.
  | "machine"
  | "usage"
  // The server admins' scoreboard (contracts/product-api.md, "Scoreboard (server admins)"): features/scoreboard.
  | "scoreboard"
  | "budgets"
  // Settings › Billing, hosted Otterflo only (contracts/plans-and-billing.md): features/billing.
  | "billing"
  // Settings › Otterflo Cloud and its Storage page (W126 to W135b; contracts/cloud-services.md).
  | "otterflo-cloud"
  | "otterflo-cloud/storage"
  // Settings › This computer, in the Otterflo app only (contracts/desktop.md, D13, D16, D17).
  | "this-mac"
  | "this-mac/drives"
  | "this-mac/claude-code";

const page = (path: string, params?: Record<string, string>): Target => ({ to: `${WORKSPACE}${path}`, ...(params ? { params } : {}) });

export const at = {
  /** Files: the workspace's home. */
  home: () => page(""),
  file: (file: FileRef) => page("/files/$file", { file: fileParam(file) }),
  /** A data source's table, open in Files (`tableId`: `public.contacts`). */
  table: (source: NamedRef, tableId: string) => page("/tables/$source/$table", { source: namedParam(source), table: tableId }),
  /** The workspace map's old address (W116): it goes to the Guide now. */
  map: () => page("/map"),
  /**
   * The Guide (Paper "Guide to Acme Studio", 3R5Y-0): what Otterflo reads before every task, the
   * workspace's, each teamspace's and the person's own instructions. It replaced the map.
   */
  guide: () => page("/guide"),
  /**
   * A memory on the Guide, scrolled to and highlighted (contracts/memory.md, "Web addresses"):
   * `/guide#memory-m_7q2x9k4d1w`.
   */
  memory: (memoryId: string) => ({ ...page("/guide"), hash: `memory-${memoryId}` }),
  /** A skill's page (contracts/skills.md, "The skill page"): `/skills/launch-email-1b77…`. */
  skill: (skill: { id: string; name?: string | null }) => page("/skills/$skill", { skill: slugWithId(skill.name, skill.id) }),
  /** New skill, in a place when the search says (features/skills/new-skill-page.tsx). */
  newSkill: () => page("/skills/new"),
  /** A teamspace's page (Paper "Teamspace plugins · Sales", 3SGX-0): `/teamspaces/sales-4f0e…`. */
  teamspace: (team: NamedRef) => page("/teamspaces/$teamspace", { teamspace: namedParam(team) }),
  /** Design: every design the person can open. */
  designs: () => page("/design"),
  /**
   * A design, open full width in Design (contracts/design.md, "Where a design opens"). In Files it
   * opens in its editor at its file address, `at.file`; shell/open-item.ts says which a place takes.
   */
  design: (design: FileRef) => page("/design/$design", { design: designParam(design) }),
  chats: () => page("/chats"),
  chat: (chat: ChatRef) => page("/chats/$chat", { chat: chatParam(chat) }),
  tasks: () => page("/tasks"),
  /** Every task across the workspace that the person can see. */
  allTasks: () => page("/tasks/all"),
  /** What is due by the end of this week, across the workspace. */
  dueTasks: () => page("/tasks/due"),
  /** Every project across the workspace. */
  allProjects: () => page("/tasks/projects"),
  task: (task: TaskRef) => {
    const title = taskTitleParam(task);
    return title ? page("/tasks/$taskId/$title", { taskId: task.id, title }) : page("/tasks/$taskId", { taskId: task.id });
  },
  team: (team: NamedRef) => page("/tasks/teams/$team", { team: namedParam(team) }),
  teamProjects: (team: NamedRef) => page("/tasks/teams/$team/projects", { team: namedParam(team) }),
  project: (project: NamedRef) => page("/projects/$project", { project: namedParam(project) }),
  /**
   * A search to link to (`search: { q, kind, team }`): it opens the ⌘K palette over Home with the
   * query and filters filled in (features/search/route.ts). Search has no page of its own.
   */
  search: () => page("/search"),
  inbox: () => page("/inbox"),
  /** Code: the change they had open last, else the first one there is (features/code/start.ts). */
  code: () => page("/code"),
  /** What is open, or was merged, in every repository; `?repo=` (its id) shows one repository's. */
  changes: (state: "open" | "merged") => page(`/code/${state}`),
  repositories: () => page("/code/repositories"),
  /** A mounted repo's own page, in Code: `/repos/acme-api-4f0e…`. In Home it opens at its folder. */
  repo: (mount: { id: string; repo?: string | null }) => page("/repos/$repo", { repo: slugWithId(mount.repo, mount.id) }),
  /** Apps: every app in Otterflo, and which of them are in the person's left menu. */
  apps: () => page("/apps"),
  /** History: what people and agents changed. */
  history: () => page("/history"),
  /** Routines (W48): the person's own, across teams. */
  routines: () => page("/routines"),
  /** Every paused routine the person can see. */
  pausedRoutines: () => page("/routines/paused"),
  /** A team folder's routines, its projects' included. */
  teamRoutines: (team: NamedRef) => page("/routines/teams/$team", { team: namedParam(team) }),
  /** A new routine (W49); `search` says where it goes and what it starts from (features/routines/paths.ts). */
  newRoutine: () => page("/routines/new"),
  routine: (routine: NamedRef) => page("/routines/$routine", { routine: namedParam(routine) }),
  editRoutine: (routine: NamedRef) => page("/routines/$routine/edit", { routine: namedParam(routine) }),
  /** The Plugins activity's home (W142): what is connected, lately, asked for, and the catalog (`?category=`). */
  plugins: () => page("/plugins"),
  /** A database's page in the Plugins activity: `/plugins/prod-database-4f0e…`. */
  database: (source: NamedRef) => page("/plugins/$source", { source: namedParam(source) }),
  /** An app account's page in the Plugins activity (W122, W142b): `/plugins/accounts/hello-acme-example-4f0e…`. */
  pluginAccount: (account: { id: string; handle?: string | null }) =>
    page("/plugins/accounts/$account", { account: slugWithId(account.handle, account.id) }),
  /**
   * A mounted repo's pull request, in Code (contracts/pull-request-review.md, "Where the page
   * lives"): `/repos/acme-api-4f0e…/pulls/318`, and `…/files`, `…/turns` or `…/commits` to read its
   * code, `…/checks` for its checks. The repo's name is only for reading; the mount's id finds it.
   */
  pull: (mount: { id: string; repo?: string | null }, number: number, tab?: "conversation" | "files" | "turns" | "checks" | "commits") =>
    tab && tab !== "conversation"
      ? page("/repos/$repo/pulls/$number/$pullTab", { repo: slugWithId(mount.repo, mount.id), number: String(number), pullTab: tab })
      : page("/repos/$repo/pulls/$number", { repo: slugWithId(mount.repo, mount.id), number: String(number) }),
  /**
   * The same for work that has no pull request yet: `/repos/acme-api-4f0e…/changes/ENG-12` for a
   * task's branch, `…/changes/4f0e…` for a chat's. It leads on to the pull request once there is one.
   */
  branch: (mount: { id: string; repo?: string | null }, from: { chatId: string } | { taskId: string }, tab?: "conversation" | "files" | "turns" | "checks" | "commits") => {
    const params = { repo: slugWithId(mount.repo, mount.id), conversation: "taskId" in from ? from.taskId : compactId(from.chatId) };
    return tab && tab !== "conversation" ? page("/repos/$repo/changes/$conversation/$pullTab", { ...params, pullTab: tab }) : page("/repos/$repo/changes/$conversation", params);
  },
  /** GitHub's page in the Plugins activity (W113a, W113b, W142b). */
  githubPlugin: () => page("/plugins/github"),
  /** Add a custom plugin (P21): a server on the web by its URL, or one on this computer in the desktop app. */
  newCustomPlugin: () => page("/plugins/custom/new"),
  /** A custom plugin's page (P22): `/plugins/custom/acme-crm-4f0e…`. */
  customPlugin: (server: NamedRef) => page("/plugins/custom/$server", { server: namedParam(server) }),
  /** Connect Postgres (W37), in the Plugins activity. */
  connectPostgres: () => page("/plugins/postgres/new"),
  settings: (which?: SettingsPage) => page(which ? `/settings/${which}` : "/settings"),
  /** A remote runner's page in Settings › Runners (W101): `/settings/runners/alexs-mac-4f0e…`. */
  runner: (runner: NamedRef) => page("/settings/runners/$runner", { runner: namedParam(runner) }),
  /** Settings › This computer (D16), in the Otterflo app only. */
  thisMac: () => page("/settings/this-mac"),
  /** Settings › This computer › Drives (D17; Folders off the Mac): every signed-in account's workspaces. */
  drives: () => page("/settings/this-mac/drives"),
  /** Settings › This computer › Claude Code (D13): the person's own Claude Code, per drive. */
  claudeCode: () => page("/settings/this-mac/claude-code"),
  /** An activity's own page, from its registry path (`/tasks`; Files is `/`). */
  activity: (path: string) => page(path === "/" ? "" : path),
};

/** The path of a target in a workspace: `/w/acme/chats/q4-renewals-4f0e…`. */
export function pathIn(workspaceSlug: string, target: Target): string {
  const params: Record<string, string> = { ...target.params, workspace: workspaceSlug };
  return target.to.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (whole, name: string) =>
    params[name] === undefined ? whole : encodeURIComponent(params[name]!),
  );
}

/** The absolute address of a target, for links people copy and share. */
export function urlIn(workspaceSlug: string, target: Target, origin = window.location.origin): string {
  return `${origin}${pathIn(workspaceSlug, target)}`;
}

/** `app.otterflo.com/w/` for the Workspace URL field (W88): the app's real host. */
export function workspaceUrlPrefix(origin = window.location.origin): string {
  return `${origin.replace(/^https?:\/\//, "")}/w/`;
}

/** The same address in another workspace slug: `/w/old/tasks?x` → `/w/new/tasks?x`. */
export function withWorkspaceSlug(href: string, slug: string): string {
  return href.replace(/^\/w\/[^/?#]*/, `/w/${encodeURIComponent(slug)}`);
}

/** The workspace slug in a path, or null outside a workspace. */
export function workspaceSlugOf(pathname: string): string | null {
  const match = /^\/w\/([^/?#]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}

/** A path inside the workspace, without `/w/{slug}`: `/w/acme/tasks/MKT-1` → `/tasks/MKT-1`. */
export function workspaceRelativePath(pathname: string): string {
  return pathname.replace(/^\/w\/[^/?#]+/, "") || "/";
}

/** Whether a path shows a Routines page: its C key makes a routine, not a task. */
export function onRoutinesPage(pathname: string): boolean {
  const rest = workspaceRelativePath(pathname);
  return pathname.startsWith("/w/") && (rest === "/routines" || rest.startsWith("/routines/"));
}

/** Whether a path shows the Files workbench: the workspace's home, a file, a table or the map. */
export function onFilesPage(pathname: string): boolean {
  const rest = workspaceRelativePath(pathname);
  return pathname.startsWith("/w/") && (rest === "/" || rest.startsWith("/files/") || rest.startsWith("/tables/"));
}

// Old links -----------------------------------------------------------------------------------

/** Where the paths of workspace pages used to start, before `/w/{slug}`. */
const OLD_PREFIXES = ["chats", "tasks", "search", "inbox", "connections", "settings", "monitors", "routines"];

/** Connections became Plugins (2026-11-28, contracts/plugins.md): its old links land on Plugins. */
const RENAMED_SETTINGS: Record<string, string> = { connections: "plugins", "connections/postgres": "plugins/postgres" };

/**
 * Where an old link without `/w/` goes, as a path inside the workspace with its query
 * (`/tasks/MKT-12`, `/files/4f0e…?chat=…`), or null when it isn't one. contracts/web-addresses.md,
 * "Redirects".
 */
export function legacyTarget(pathname: string, searchStr: string): string | null {
  const parts = pathname.split("/").filter(Boolean).map((part) => safeDecode(part));
  const query = new URLSearchParams(searchStr.startsWith("?") ? searchStr.slice(1) : searchStr);
  const withQuery = (path: string, drop: string[] = []) => {
    for (const key of drop) query.delete(key);
    const rest = query.toString();
    return rest ? `${path}?${rest}` : path;
  };
  const encode = (values: string[]) => values.map((value) => encodeURIComponent(value)).join("/");

  if (parts.length === 0) {
    const file = query.get("file");
    if (file?.startsWith("table:")) {
      const at = file.indexOf(":", "table:".length);
      const source = file.slice("table:".length, at);
      const table = at > 0 ? file.slice(at + 1) : "";
      if (source && table) return withQuery(`/${encode(["tables", compactId(source), table])}`, ["file"]);
      return withQuery("", ["file"]);
    }
    if (file) return withQuery(`/files/${encodeURIComponent(compactId(file))}`, ["file"]);
    return withQuery("");
  }
  const [first, second, third, fourth] = parts as [string, ...string[]];
  if (!OLD_PREFIXES.includes(first)) return null;
  // Monitors was the placeholder Routines replaced.
  if (first === "monitors") return withQuery("/routines");
  if (first === "chats" && second) return withQuery(`/${encode(["chats", compactId(second)])}`);
  if (first === "connections") return withQuery(second ? `/${encode(["plugins", compactId(second)])}` : "/plugins");
  if (first === "settings" && second) {
    const renamed = RENAMED_SETTINGS[parts.slice(1).join("/")];
    if (renamed) return withQuery(`/settings/${renamed}`);
  }
  if (first === "tasks" && second === "projects" && third) return withQuery(`/${encode(["projects", compactId(third)])}`);
  if (first === "tasks" && second === "teams" && third) {
    return withQuery(`/${encode(["tasks", "teams", compactId(third), ...(fourth ? [fourth] : [])])}`);
  }
  return withQuery(`/${encode(parts)}`);
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Only paths inside the app, so `?next=` can't send anyone to another site. */
export function safePath(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : undefined;
}
