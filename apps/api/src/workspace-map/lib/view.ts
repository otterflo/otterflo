// One person's view of a workspace's map (contracts/workspace-map.md, "Per-person filtering"):
// only the team folders they can open, and "/" adding up those alone. Permissions attach to share
// roots, so everything inside a folder they can open is theirs to see. Framework-free.
import { type CachedFolder, type CachedMap, emptyCounts, type MapActivity, type MapDatabase, type MapFolderView, type MapNote, type MapTeam, type RepoFolder, type RepoInfo } from './map-types.js';

/** What a person can open: every share root (owners and admins), or these. */
export interface RootAccess {
  all: boolean;
  roots: ReadonlySet<string>;
}

export interface MapViewInput {
  map: CachedMap;
  teams: readonly MapTeam[];
  access: RootAccess;
  /** Narrows the view further: a task run's team folder, or the folders every member can open. */
  only?: ReadonlySet<string> | null;
  databases?: readonly MapDatabase[];
  repos?: readonly RepoFolder[];
}

/** The top of the workspace, as one reader sees it. */
export const TOP = '/';

/** A folder in one reader's view: a cached folder, or the top of the workspace. */
export type ViewFolder = CachedFolder | typeof TOP;

const fold = (value: string) => value.toLowerCase();

export class MapView {
  private readonly teamByRoot: Map<string, MapTeam>;
  private readonly visible: CachedFolder[];
  private readonly repoByPath: Map<string, RepoInfo>;
  /** A repo folder's note: its README's first lines (storage holds nothing there). */
  private readonly readmeByPath: Map<string, MapNote>;
  private readonly databasesByRoot = new Map<string, Array<Omit<MapDatabase, 'teamId'>>>();

  constructor(private readonly input: MapViewInput) {
    this.teamByRoot = new Map(input.teams.map((team) => [team.rootId, team]));
    // A root no team owns is left out: what can't be placed is never shown.
    this.visible = input.map.roots
      .map((id) => input.map.folders[id])
      .filter((folder): folder is CachedFolder => !!folder && this.teamByRoot.has(folder.rootId) && this.canOpen(folder.rootId));
    this.repoByPath = new Map((input.repos ?? []).map(({ path, readme: _readme, ...repo }) => [fold(path.replace(/\/+$/, '')), repo]));
    this.readmeByPath = new Map((input.repos ?? []).flatMap(({ path, readme }) => (readme?.lines.length ? [[fold(path.replace(/\/+$/, '')), readme] as const] : [])));
    const rootOfTeam = new Map(input.teams.map((team) => [team.id, team.rootId]));
    for (const database of input.databases ?? []) {
      const rootId = rootOfTeam.get(database.teamId);
      if (!rootId) continue;
      const { teamId: _teamId, ...shown } = database;
      const list = this.databasesByRoot.get(rootId) ?? [];
      list.push(shown);
      this.databasesByRoot.set(rootId, list);
    }
    for (const list of this.databasesByRoot.values()) list.sort((a, b) => fold(a.name).localeCompare(fold(b.name), 'en') || (a.id < b.id ? -1 : 1));
  }

  get map(): CachedMap {
    return this.input.map;
  }

  canOpen(rootId: string): boolean {
    if (this.input.only && !this.input.only.has(rootId)) return false;
    return this.input.access.all || this.input.access.roots.has(rootId);
  }

  /** The team folders the reader can open, in tree order. */
  roots(): CachedFolder[] {
    return this.visible;
  }

  /** A folder's folders, in tree order. */
  children(folder: ViewFolder): CachedFolder[] {
    if (folder === TOP) return this.visible;
    return folder.children.map((id) => this.input.map.folders[id]).filter((child): child is CachedFolder => !!child);
  }

  /**
   * The folder at a path the reader can open (names compare without case), "/" for the top, or
   * null: nothing there, a file, a design, or a folder in a team folder they can't open. Callers
   * answer all of these the same way.
   */
  resolve(path: string): ViewFolder | null {
    const segments = path.split('/').filter((segment) => segment.length > 0);
    if (!segments.length) return TOP;
    let folder: CachedFolder | undefined = this.visible.find((root) => fold(root.name) === fold(segments[0]!));
    for (const segment of segments.slice(1)) {
      if (!folder) return null;
      folder = this.children(folder).find((child) => fold(child.name) === fold(segment));
    }
    return folder ?? null;
  }

  team(folder: ViewFolder): MapTeam | null {
    return folder === TOP ? null : (this.teamByRoot.get(folder.rootId) ?? null);
  }

  repo(folder: ViewFolder): RepoInfo | null {
    return folder === TOP ? null : (this.repoByPath.get(fold(folder.path)) ?? null);
  }

  /** A repo folder's README lines, as its note (contracts/workspace-map.md, "Repository folders"). */
  readme(folder: ViewFolder): MapNote | null {
    return folder === TOP ? null : (this.readmeByPath.get(fold(folder.path)) ?? null);
  }

  databases(folder: ViewFolder): Array<Omit<MapDatabase, 'teamId'>> {
    return folder !== TOP && folder.depth === 1 ? (this.databasesByRoot.get(folder.id) ?? []) : [];
  }

  /** The top's totals: the team folders the reader can open, and nothing else. */
  top(): Pick<CachedFolder, 'counts' | 'size' | 'lastActivity'> {
    const counts = emptyCounts();
    let size = 0;
    let lastActivity: MapActivity | null = null;
    for (const root of this.visible) {
      for (const key of Object.keys(counts) as Array<keyof typeof counts>) counts[key] += root.counts[key];
      counts.folders += 1;
      size += root.size;
      if (root.lastActivity && (!lastActivity || Date.parse(root.lastActivity.at) > Date.parse(lastActivity.at))) lastActivity = root.lastActivity;
    }
    return { counts, size, lastActivity };
  }

  path(folder: ViewFolder): string {
    return folder === TOP ? TOP : folder.path;
  }

  /**
   * A folder as an answer shows it, with `children` to `depth` levels. `budget.folders` caps how
   * many folders the whole answer holds; past it, `children` is null and `budget.truncated` set.
   */
  toView(folder: ViewFolder, depth: number, budget: { folders: number; truncated: boolean }, options: { noteLines?: number } = {}): MapFolderView {
    const view = this.shallow(folder, options);
    const level: Array<{ view: MapFolderView; folder: ViewFolder; depth: number }> = [{ view, folder, depth }];
    // Breadth first, so a cut keeps the top levels.
    while (level.length) {
      const item = level.shift()!;
      if (item.depth < 1) continue;
      const children = this.children(item.folder);
      if (children.length > budget.folders) {
        budget.truncated = true;
        continue;
      }
      budget.folders -= children.length;
      item.view.children = children.map((child) => {
        const childView = this.shallow(child, options);
        level.push({ view: childView, folder: child, depth: item.depth - 1 });
        return childView;
      });
    }
    return view;
  }

  /** A folder's own fields, without `children`. */
  shallow(folder: ViewFolder, options: { noteLines?: number } = {}): MapFolderView {
    const team = this.team(folder);
    const repo = this.repo(folder);
    const own = folder === TOP ? { ...this.top(), project: false, note: null, keyFiles: [] } : folder;
    const source = own.note ?? this.readme(folder);
    const note = source ? { file: source.file, lines: options.noteLines === undefined ? source.lines : source.lines.slice(0, options.noteLines) } : null;
    return {
      kind: repo ? 'repo' : 'folder',
      name: folder === TOP ? '' : folder.name,
      path: this.path(folder),
      team: team ? { id: team.id, name: team.name, key: team.key } : null,
      project: own.project,
      counts: { ...own.counts },
      size: own.size,
      lastActivity: own.lastActivity,
      note: note && note.lines.length ? note : null,
      keyFiles: own.keyFiles,
      databases: this.databases(folder),
      repo,
      summary: null,
      children: null,
    };
  }
}
