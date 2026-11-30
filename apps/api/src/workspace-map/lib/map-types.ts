// The workspace map's shapes (contracts/workspace-map.md). Framework-free.

/** Everything below a folder, by type. The types add up to `files`; designs and folders are counted apart. */
export interface MapCounts {
  folders: number;
  files: number;
  documents: number;
  tasks: number;
  designs: number;
  code: number;
  data: number;
  images: number;
  media: number;
  other: number;
}

export const FILE_TYPES = ['documents', 'tasks', 'code', 'data', 'images', 'media', 'other'] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const emptyCounts = (): MapCounts => ({
  folders: 0,
  files: 0,
  documents: 0,
  tasks: 0,
  designs: 0,
  code: 0,
  data: 0,
  images: 0,
  media: 0,
  other: 0,
});

export interface MapActivity {
  at: string;
  /** "Alex Morgan", or "Claude Code for Alex Morgan". */
  by: string;
}

export interface MapNote {
  /** The note's file name, as storage spells it: AGENTS.md or README.md. */
  file: string;
  lines: string[];
}

export interface MapKeyFile {
  name: string;
  size: number | null;
  updatedAt: string;
}

/** A folder as the cache keeps it: built from the storage tree, the same for every person. */
export interface CachedFolder {
  id: string;
  /** Null for share roots (team folders). */
  parentId: string | null;
  rootId: string;
  name: string;
  path: string;
  /** 1 for a team folder. */
  depth: number;
  project: boolean;
  counts: MapCounts;
  size: number;
  lastActivity: MapActivity | null;
  /** With the note file's node and version, so a rebuild reads it again only when it changed. */
  note: (MapNote & { nodeId: string; version: number | null }) | null;
  keyFiles: MapKeyFile[];
  /** Its folders' ids, in tree order. Folders past the cache's limit are left out (they still count). */
  children: string[];
}

/** One workspace's map as the cache keeps it. */
export interface CachedMap {
  format: 1;
  workspaceId: string;
  /** The storage cursor the tree was read at. */
  cursor: string;
  builtAt: string;
  /** Share roots, in tree order. */
  roots: string[];
  folders: Record<string, CachedFolder>;
  /** Folders left out past the limit. */
  omittedFolders: number;
}

/** A team, as the map names a folder's owner. */
export interface MapTeam {
  id: string;
  name: string;
  key: string;
  rootId: string;
  isGeneral: boolean;
}

/** A data source mounted in a team folder (contracts/data-sources.md). */
export interface MapDatabase {
  id: string;
  name: string;
  kind: string;
  status: string;
  tables: number;
  teamId: string;
}

/** What a repository folder carries (contracts/workspace-map.md, "Repository folders"). */
export interface RepoInfo {
  /** owner/name */
  repo: string;
  defaultBranch: string | null;
  build: string | null;
  test: string | null;
  /** What the mount keeps from GitHub (contracts/github.md, "Repo info"). */
  summary: string | null;
  description: string | null;
  languages: string[];
  /** How many pull requests are open: `describe_folder` only; null in the map. */
  openPullRequests: number | null;
}

/** A GitHub repository mounted at a path in the tree, with its README's first lines for the folder's note. */
export interface RepoFolder extends RepoInfo {
  path: string;
  readme?: MapNote | null;
}

/** A folder as an answer shows it (REST, describe_folder): "A folder" in the contract. */
export interface MapFolderView {
  kind: 'folder' | 'repo';
  name: string;
  path: string;
  team: { id: string; name: string; key: string } | null;
  project: boolean;
  counts: MapCounts;
  size: number;
  lastActivity: MapActivity | null;
  note: MapNote | null;
  keyFiles: MapKeyFile[];
  databases: Array<Omit<MapDatabase, 'teamId'>>;
  repo: RepoInfo | null;
  /** Reserved for an optional one-line summary, later. Always null. */
  summary: null;
  children: MapFolderView[] | null;
}
