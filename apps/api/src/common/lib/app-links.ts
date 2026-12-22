/**
 * Links into the web app (contracts/web-addresses.md, "Links the API builds"). Every link the API
 * builds, in emails and elsewhere, comes from here, never by hand. Plain TypeScript, so Better
 * Auth's options can use it too.
 *
 * `readableSlug` has a twin in the web app (apps/web/src/lib/links.ts): both pass the same
 * examples (contracts/web-addresses.md, "Readable slugs").
 */

/** The longest readable part of an address. */
export const READABLE_SLUG_MAX = 60;

/**
 * An item's readable slug: Unicode NFKD, accents dropped, lowercase, every run of characters
 * other than a–z and 0–9 one dash, no dashes at either end, at most 60 characters.
 * "Café Acme!" → "cafe-acme"; "東京" → "".
 */
export function readableSlug(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, READABLE_SLUG_MAX)
    .replace(/-+$/, '');
}

/** A UUID without its dashes: 32 lowercase hex digits. */
export function compactId(id: string): string {
  return id.replace(/-/g, '').toLowerCase();
}

/** "Launch plan", id → "launch-plan-4f0e…"; a text that leaves nothing gives the id alone. */
export function slugWithId(text: string | null | undefined, id: string): string {
  const slug = readableSlug(text);
  return slug ? `${slug}-${compactId(id)}` : compactId(id);
}

/** The text a file's address is made from: its name without a final `.md`, in any case. */
export function fileSlugText(name: string): string {
  return name.replace(/\.md$/i, '');
}

const base = (webUrl: string) => webUrl.replace(/\/+$/, '');

/** `WEB_URL/w/{slug}{path}`: a workspace page. `path` starts with `/`, or is empty for its home. */
export function workspaceUrl(webUrl: string, slug: string, path = ''): string {
  const rest = path && !path.startsWith('/') ? `/${path}` : path;
  return `${base(webUrl)}/w/${encodeURIComponent(slug)}${rest}`;
}

/** `WEB_URL/w/{slug}/inbox`. */
export function inboxUrl(webUrl: string, slug: string): string {
  return workspaceUrl(webUrl, slug, '/inbox');
}

/** `WEB_URL/w/{slug}/files/{name}-{id}`. */
export function fileUrl(webUrl: string, slug: string, file: { id: string; name: string }): string {
  return workspaceUrl(webUrl, slug, `/files/${encodeURIComponent(slugWithId(fileSlugText(file.name), file.id))}`);
}

/** `WEB_URL/w/{slug}/chats/{title}-{id}`, or `…/chats/{id}` while it has no title. */
export function chatUrl(webUrl: string, slug: string, chat: { id: string; title: string | null | undefined }): string {
  return workspaceUrl(webUrl, slug, `/chats/${encodeURIComponent(slugWithId(chat.title, chat.id))}`);
}

/** `WEB_URL/w/{slug}/tasks/{taskId}/{title}`, or `…/tasks/{taskId}` when the title leaves nothing. */
export function taskUrl(webUrl: string, slug: string, task: { id: string; title: string | null | undefined }): string {
  const title = readableSlug(task.title);
  return workspaceUrl(webUrl, slug, `/tasks/${encodeURIComponent(task.id)}${title ? `/${encodeURIComponent(title)}` : ''}`);
}

/** `WEB_URL/w/{slug}/projects/{name}-{id}`. */
export function projectUrl(webUrl: string, slug: string, project: { id: string; name: string }): string {
  return workspaceUrl(webUrl, slug, `/projects/${encodeURIComponent(slugWithId(project.name, project.id))}`);
}

/** `WEB_URL/w/{slug}/routines/{name}-{id}`. */
export function routineUrl(webUrl: string, slug: string, routine: { id: string; name: string }): string {
  return workspaceUrl(webUrl, slug, `/routines/${encodeURIComponent(slugWithId(routine.name, routine.id))}`);
}

/** `WEB_URL/w/{slug}/plugins/{name}-{id}`: a database's page in Plugins. */
export function databaseUrl(webUrl: string, slug: string, source: { id: string; name: string }): string {
  return workspaceUrl(webUrl, slug, `/plugins/${encodeURIComponent(slugWithId(source.name, source.id))}`);
}

/** `WEB_URL/w/{slug}/tables/{source}-{id}/{schema.table}`: a database's table, open in Files. */
export function tableUrl(webUrl: string, slug: string, source: { id: string; name: string }, tableId: string): string {
  return workspaceUrl(webUrl, slug, `/tables/${encodeURIComponent(slugWithId(source.name, source.id))}/${encodeURIComponent(tableId)}`);
}

/** `WEB_URL/w/{slug}/plugins/accounts/{handle}-{id}`: an app account's page in the Plugins activity. */
export function pluginAccountUrl(webUrl: string, slug: string, account: { id: string; handle: string }): string {
  return workspaceUrl(webUrl, slug, `/plugins/accounts/${encodeURIComponent(slugWithId(account.handle, account.id))}`);
}

/** `WEB_URL/w/{slug}/plugins/custom/{name}-{id}`: a custom plugin's page (an MCP server added by its address). */
export function customPluginUrl(webUrl: string, slug: string, server: { id: string; name: string }): string {
  return workspaceUrl(webUrl, slug, `/plugins/custom/${encodeURIComponent(slugWithId(server.name, server.id))}`);
}

/** `WEB_URL/invite/{invitationId}`: no workspace, since the invitee isn't in it yet. */
export function inviteUrl(webUrl: string, invitationId: string): string {
  return `${base(webUrl)}/invite/${encodeURIComponent(invitationId)}`;
}

/**
 * Links to one workspace's items, as the MCP tools give them to agents (`url` on a task, a file,
 * a routine…), so an agent can link what it mentions and the chat shows it as a card. A file's
 * link is also a folder's and a design's: the app tells them apart.
 */
export interface WorkspaceLinks {
  file(node: { id: string; name: string }): string;
  task(task: { id: string; title: string | null | undefined }): string;
  project(project: { id: string; name: string }): string;
  chat(chat: { id: string; title: string | null | undefined }): string;
  routine(routine: { id: string; name: string }): string;
  database(source: { id: string; name: string }): string;
  table(source: { id: string; name: string }, tableId: string): string;
  pluginAccount(account: { id: string; handle: string }): string;
}

/** Where a tool finds its workspace's links, once it needs them; null when they can't be made. */
export type WorkspaceLinksSource = () => Promise<WorkspaceLinks | null>;

export function workspaceLinks(webUrl: string, slug: string): WorkspaceLinks {
  return {
    file: (node) => fileUrl(webUrl, slug, node),
    task: (task) => taskUrl(webUrl, slug, task),
    project: (project) => projectUrl(webUrl, slug, project),
    chat: (chat) => chatUrl(webUrl, slug, chat),
    routine: (routine) => routineUrl(webUrl, slug, routine),
    database: (source) => databaseUrl(webUrl, slug, source),
    table: (source, tableId) => tableUrl(webUrl, slug, source, tableId),
    pluginAccount: (account) => pluginAccountUrl(webUrl, slug, account),
  };
}

/** The links of a source, or null without one (or when it fails): tools answer without `url` then. */
export async function linksFrom(source: WorkspaceLinksSource | null | undefined): Promise<WorkspaceLinks | null> {
  if (!source) return null;
  return source().catch(() => null);
}
