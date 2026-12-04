import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import { buildMap } from '../../lib/build-map.js';
import { MapView } from '../../lib/view.js';
import { sampleTree, TEAMS, WS } from '../../lib/__tests__/fixtures.js';
import type { RepoFoldersService } from '../repo-folders.service.js';
import { WorkspaceMapToolsFactory } from '../workspace-map-tools.js';
import type { WorkspaceMapService } from '../workspace-map.service.js';

const WEB = 'https://app.acme.example';
const links = workspaceLinks(WEB, 'acme');
const actor = { userId: 'u-alex', name: 'Alex Morgan', email: 'alex@acme.example' } as Actor;

/** describe_folder over the sample tree, as an owner who sees every team folder. */
function tools(withLinks: boolean) {
  const view = new MapView({
    map: buildMap({ workspaceId: WS, cursor: '1', nodes: sampleTree().nodes, builtAt: new Date('2026-12-03T10:00:00.000Z') }),
    teams: TEAMS,
    access: { all: true, roots: new Set() },
    databases: [],
  });
  const maps = { viewFor: async () => view } as unknown as WorkspaceMapService;
  return new WorkspaceMapToolsFactory(maps, {} as RepoFoldersService).for({
    actor,
    workspaceId: WS,
    reach: async () => null,
    ...(withLinks ? { links: async () => links } : {}),
  });
}

describe('describe_folder gives the folder and its folders their pages in the app (url)', () => {
  it('links the folder and each folder one level down; the files are untouched', async () => {
    const shown = (await tools(true).describe({ path: '/Marketing' })) as { url: string; children: Array<{ path: string; url: string }> };
    expect(shown.url).toBe(links.file({ id: 'id:/Marketing', name: 'Marketing' }));
    expect(shown.children.map((child) => [child.path, child.url])).toEqual([
      ['/Marketing/Spring launch', links.file({ id: 'id:/Marketing/Spring launch', name: 'Spring launch' })],
    ]);
  });

  it('answers without url when the server has no links', async () => {
    const shown = (await tools(false).describe({ path: '/Marketing' })) as { children: object[] };
    expect(shown).not.toHaveProperty('url');
    expect(shown.children[0]).not.toHaveProperty('url');
  });
});
