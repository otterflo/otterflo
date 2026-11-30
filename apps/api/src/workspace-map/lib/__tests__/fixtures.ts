// A small workspace tree for the map's unit tests: storage nodes as `GET /v1/tree` lists them.
import type { StorageNode } from '../../../storage/lib/storage.types.js';
import type { MapTeam } from '../map-types.js';

export const WS = '0b9c6c1e-0000-4000-8000-000000000001';
const ALEX = { userId: 'u-alex', name: 'Alex Morgan' };

/** Builds nodes with ids from their paths, so tests can name them. */
export class Tree {
  readonly nodes: StorageNode[] = [];
  private readonly ids = new Map<string, StorageNode>();

  root(name: string, at = '2026-11-20T09:00:00.000Z'): this {
    const id = `id:/${name}`;
    const node: StorageNode = { id, parentId: null, rootId: id, kind: 'folder', name, path: `/${name}`, updatedAt: at, updatedBy: ALEX };
    this.nodes.push(node);
    this.ids.set(node.path, node);
    return this;
  }

  folder(path: string, at = '2026-11-20T09:00:00.000Z'): this {
    return this.add(path, 'folder', { updatedAt: at });
  }

  file(path: string, size = 100, at = '2026-11-21T09:00:00.000Z', extra: Partial<StorageNode> = {}): this {
    return this.add(path, 'file', { size, version: 1, updatedAt: at, ...extra });
  }

  id(path: string): string {
    return this.ids.get(path)!.id;
  }

  private add(path: string, kind: 'file' | 'folder', extra: Partial<StorageNode>): this {
    const segments = path.split('/').filter(Boolean);
    const parentPath = `/${segments.slice(0, -1).join('/')}`;
    const parent = this.ids.get(parentPath);
    if (!parent) throw new Error(`No parent for ${path}`);
    const node: StorageNode = {
      id: `id:${path}`,
      parentId: parent.id,
      rootId: parent.rootId,
      kind,
      name: segments.at(-1)!,
      path,
      updatedAt: '2026-11-20T09:00:00.000Z',
      updatedBy: ALEX,
      ...extra,
    };
    this.nodes.push(node);
    this.ids.set(path, node);
    return this;
  }
}

export const team = (name: string, key: string, isGeneral = false): MapTeam => ({ id: `team:${name}`, name, key, rootId: `id:/${name}`, isGeneral });

/** General (everyone), Marketing (Sam's team) and Finance (private to Sam). */
export function sampleTree(): Tree {
  return new Tree()
    .root('General')
    .file('/General/AGENTS.md', 300, '2026-11-22T10:00:00.000Z')
    .file('/General/handbook.md', 2_000)
    .file('/General/logo.png', 5_000, '2026-11-21T09:00:00.000Z', { mediaType: 'image/png' })
    .folder('/General/Company')
    .file('/General/Company/brand.md', 400)
    .root('Marketing')
    .folder('/Marketing/Spring launch')
    .file('/Marketing/Spring launch/project.md', 200)
    .folder('/Marketing/Spring launch/tasks')
    .file('/Marketing/Spring launch/tasks/MKT-1 Draft the brief.md', 100, '2026-11-26T08:00:00.000Z')
    .folder('/Marketing/Spring launch/social-posts.design')
    .file('/Marketing/Spring launch/social-posts.design/manifest.json', 50)
    .folder('/Marketing/Spring launch/social-posts.design/artboards')
    .file('/Marketing/Spring launch/social-posts.design/artboards/a1.html', 900, '2026-11-27T08:00:00.000Z')
    .file('/Marketing/budget.csv', 700)
    .root('Finance')
    .folder('/Finance/Acquisition of Zephyr')
    .file('/Finance/Acquisition of Zephyr/README.md', 300)
    .file('/Finance/q4-forecast.xlsx', 9_000);
}

export const TEAMS: MapTeam[] = [team('General', 'GEN', true), team('Marketing', 'MKT'), team('Finance', 'FIN')];
