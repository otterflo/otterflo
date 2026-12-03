// The one-time rename of designs made before 2026-12-03 (contracts/design.md, "The one-time
// rename"): the steps for one folder tree, whoever does them. Otterflo does them in team folders
// (ProjectsFolderMoveService, as "Otterflo"); a person does them in their own My files, with their
// own access (MyFilesDesignsService). Framework-free.
import { DESIGN_SUFFIX, designDisplayName } from '@otterflo/design';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { DesignError, DesignFiles, insideDesign, type KitReader } from './design-files.js';
import { legacyDesignFolders, refreshDesign } from './design-index.js';

/** A legacy design's rename about to be made, recorded so a pass cut short still finishes it. */
export interface DesignRename {
  kind: 'design';
  nodeId: string;
  rootId: string;
  from: string;
  to: string;
}

/** Who renames, and what is recorded, for one folder tree's legacy designs. */
export interface LegacyRenameSteps<F> {
  /** Lists and writes in the tree: finds the designs, makes a missing design.json, renames. */
  mover: StorageSession;
  /** Records a rename before it is made. */
  following(rename: DesignRename): Promise<void>;
  /** Clears a rename that was refused (it never happened). */
  followed(nodeId: string): Promise<void>;
  /** After the rename: what names the design by its path follows it, its own files are seen to (tidyRenamedDesign), and the record is cleared. */
  after(rename: DesignRename): Promise<F>;
  /** A design that keeps its name, and why (logged by the caller). */
  keep(path: string, reason: string): void;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
const joinPath = (folder: string, name: string) => (folder === '/' ? `/${name}` : `${folder}/${name}`);

/** The legacy designs below `rootId`, as `mover` lists them: `<name>.design` folders, not inside another, by path. */
export async function findLegacyDesigns(mover: StorageSession, rootId: string): Promise<StorageNode[]> {
  return legacyDesignFolders((await mover.list({ under: rootId, match: DESIGN_SUFFIX })).nodes);
}

/**
 * Renames one legacy design `<name>.design` to `<name>`: design.json first when it has none (so it
 * stays a design at every step), then the rename, then `steps.after`. A name taken, a design inside
 * another, or a refusal from storage keeps it as it is (`steps.keep`); storage being down throws.
 * Answers what `after` answered, or null when the design kept its name.
 */
export async function renameLegacyDesign<F>(design: StorageNode, rootId: string, steps: LegacyRenameSteps<F>): Promise<{ from: string; to: string; followed: F } | null> {
  const { mover } = steps;
  const name = designDisplayName(design.name);
  const to = joinPath(parentOf(design.path), name);
  // Part of a design marked by design.json (in its assets, say): not a design of its own.
  if (await insideDesign(mover, parentOf(design.path))) {
    steps.keep(design.path, 'it is inside another design');
    return null;
  }
  const taken = await mover.resolve(to);
  if (taken && taken.id !== design.id) {
    steps.keep(design.path, `${to} is taken`);
    return null;
  }
  try {
    await new DesignFiles(mover).ensureManifest({ node: design, path: design.path, name: design.name });
  } catch (error) {
    if (!(error instanceof DesignError) || error.status === 503) throw error;
    steps.keep(design.path, error.message);
    return null;
  }
  const rename: DesignRename = { kind: 'design', nodeId: design.id, rootId, from: design.path, to };
  await steps.following(rename);
  let renamed: StorageNode;
  try {
    renamed = await mover.rename(design.id, name);
  } catch (error) {
    if (!(error instanceof StorageError) || error.unavailable || error.status === 401) throw error;
    await steps.followed(design.id);
    steps.keep(design.path, error.status === 409 ? `${to} is taken` : error.message);
    return null;
  }
  return { from: design.path, to: renamed.path, followed: await steps.after({ ...rename, to: renamed.path }) };
}

/**
 * A renamed design's own files: its legacy `<id>.html` artboard files renamed after their
 * artboards (by `mover`, which lists and writes), design.json's `files` and index.html (by `files`,
 * which also reads). Answers why they stay as they are when the design is gone or no longer one;
 * storage being down throws.
 */
export async function tidyRenamedDesign(files: StorageSession, mover: StorageSession, nodeId: string, kitReader?: KitReader): Promise<string | null> {
  try {
    await refreshDesign(new DesignFiles(files), nodeId, { renamer: async () => mover, renameLegacy: true, kitReader });
    return null;
  } catch (error) {
    if (!(error instanceof DesignError) || error.status === 503) throw error;
    return error.message;
  }
}
