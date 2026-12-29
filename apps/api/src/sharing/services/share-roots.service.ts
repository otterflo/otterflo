import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import { chatFilesRootName } from '../../chats/lib/chat-files.js';
import { MY_FILES, OLD_MY_FILES } from '../../my-files/lib/my-files.js';
import { SHARED_WITH_YOU } from '../../person-shares/lib/person-shares.js';
import {
  type ChatFilesRoot,
  folderKey,
  type PeopleFiles,
  type Reader,
  readerFor,
  type RootAccess,
  type TeamRoot,
  withChatFiles,
  withMyFiles,
} from '../lib/hidden-parts.js';
import { isPluginCallTool } from '../lib/plugin-uses.js';
import { isSourceTool, type SourceUse } from '../lib/source-uses.js';
import { isHelperResultTool, OTTERFLO_SERVER, skillStepName, stepPlaces, teamFolderOf } from '../lib/step-places.js';
import { HelperUsesService } from './helper-uses.service.js';
import { SkillStepPlaces } from './skill-step-places.service.js';
import { PluginUsesService, type StepAccounts } from './plugin-uses.service.js';
import { SourceUsesService } from './source-uses.service.js';

const NONE: RootAccess = { all: false, roots: new Set() };

/** A run as the share roots need it: whose it is, and whether its person let it reach their My files. */
export interface RunRef {
  /** The run's id: a lead's helpers are found by it. */
  id?: string;
  workspaceId: string;
  startedBy: string;
  chatId?: string | null;
  myFiles?: boolean;
}

/** Where a chat run's step or approval card works: its share roots, and for a source tool the data sources it looked at. */
export interface StepUse {
  roots: string[];
  /** Set for `query_source` and `describe_source` only. */
  sources: { uses: SourceUse[]; all: boolean } | null;
  /** Set for `run_plugin_api` and `get_plugin_result` only: the app accounts it used (contracts/chat-sharing.md, "Plugins"). */
  plugins?: StepAccounts | null;
  /**
   * Where it works couldn't be told (lib/step-places.ts, `UNPLACED`): `roots` are every folder its
   * person can open, fail closed, and its hidden marker names none of them. For a plugin call,
   * its account couldn't be told: `plugins` is every account its person could use.
   */
  unplaced?: true;
}

/** The share roots a step uses, and whether they are every folder because where it works couldn't be told. */
export interface StepRoots {
  roots: string[];
  unplaced: boolean;
}

/**
 * Share roots (team folders) as the hidden parts of shared chats need them: what a person can
 * open now, folder names, and the roots a chat run's step used (contracts/chat-sharing.md).
 * Access follows the storage tokens' rule: owners and admins open every root, members General
 * and their teams' roots, and someone who left the workspace none.
 */
@Injectable()
export class ShareRootsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tasks: TasksService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly helperUses: HelperUsesService,
    private readonly skillPlaces: SkillStepPlaces,
  ) {}

  /** The workspace's teams and their folders. */
  async teams(workspaceId: string): Promise<TeamRoot[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<{ id: string; name: string; key: string; root_id: string }> = await this.dataSource.query(
      `SELECT "id", "name", "key", "root_id" FROM "teams" WHERE "workspace_id" = $1 ORDER BY lower("name"), "id"`,
      [workspaceId],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, key: row.key, rootId: row.root_id }));
  }

  /** What a person can open in a workspace now. */
  async accessOf(workspaceId: string, userId: string): Promise<RootAccess> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return NONE;
    const members: Array<{ role: string }> = await this.dataSource.query(
      `SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    if (!members.length) return NONE;
    if (primaryRole(members[0]!.role) !== 'member') return { all: true, roots: new Set() };
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT t."root_id" FROM "teams" t
       WHERE t."workspace_id" = $1
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [workspaceId, userId],
    );
    return { all: false, roots: new Set(rows.map((row) => row.root_id)) };
  }

  /** Every share root a person can open now, by id. */
  async rootsOf(workspaceId: string, userId: string, teams?: readonly TeamRoot[]): Promise<string[]> {
    const access = await this.accessOf(workspaceId, userId);
    if (!access.all) return [...access.roots];
    return (teams ?? (await this.teams(workspaceId))).map((team) => team.rootId);
  }

  /**
   * A reader's view of the workspace's folders, as their access is now. With `chatId`, as a reader
   * of that chat: its own files are theirs to open (withChatFiles).
   */
  async reader(workspaceId: string, userId: string, teams?: readonly TeamRoot[], chatId?: string | null): Promise<Reader> {
    const [all, access, files, people] = await Promise.all([
      teams ? Promise.resolve(teams) : this.teams(workspaceId),
      this.accessOf(workspaceId, userId),
      this.chatFiles(chatId),
      this.peopleFiles(workspaceId, userId),
    ]);
    // Their own My files is theirs to open; someone else's is "<Person>'s files" (contracts/chat-sharing.md).
    return withMyFiles(withChatFiles(readerFor(all, access), files), people);
  }

  /** Every My files in the workspace by its person's name, and the reader's own. */
  async peopleFiles(workspaceId: string, userId: string): Promise<PeopleFiles> {
    if (!isUuid(workspaceId)) return { own: null, names: new Map() };
    const rows: Array<{ user_id: string; root_id: string; name: string | null; email: string | null }> = await this.dataSource.query(
      `SELECT pr."user_id", pr."root_id", u."name", u."email" FROM "person_roots" pr LEFT JOIN "users" u ON u."id" = pr."user_id"
       WHERE pr."workspace_id" = $1`,
      [workspaceId],
    );
    return {
      own: rows.find((row) => row.user_id === userId)?.root_id ?? null,
      names: new Map(rows.map((row) => [row.root_id, row.name?.trim() || row.email || 'Someone'])),
    };
  }

  /** The My files a run may reach: its person's, when they chose it for a chat run, else null. */
  async myFilesOfRun(run: RunRef): Promise<string | null> {
    if (!run.myFiles || !isUuid(run.workspaceId) || !isUuid(run.startedBy)) return null;
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT "root_id" FROM "person_roots" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [run.workspaceId, run.startedBy],
    );
    return rows[0]?.root_id ?? null;
  }

  /**
   * The My files that items shared with a run's person live in, when the run may reach their files
   * (contracts/person-shares.md, "Agents"): a step under `/Shared with you` counts them as its
   * folders, which no reader but their owners can open, so it is hidden from the chat's others.
   */
  async sharedRootsOfRun(run: RunRef): Promise<string[]> {
    if (!run.myFiles || !isUuid(run.workspaceId) || !isUuid(run.startedBy)) return [];
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT "root_id" FROM "person_shares" WHERE "workspace_id" = $1 AND "user_id" = $2 ORDER BY "root_id"`,
      [run.workspaceId, run.startedBy],
    );
    return rows.map((row) => row.root_id);
  }

  /**
   * Every share root a run could reach, for a step that counts as all of them (fail closed): what
   * its person can open, and their My files (and the My files of what others shared with them)
   * when the run may reach it.
   */
  async runRootsOf(run: RunRef, teams?: readonly TeamRoot[]): Promise<string[]> {
    const [roots, mine, shared] = await Promise.all([this.rootsOf(run.workspaceId, run.startedBy, teams), this.myFilesOfRun(run), this.sharedRootsOfRun(run)]);
    return [...roots, ...(mine ? [mine] : []), ...shared];
  }

  /** A chat's own files' root, when it has files (contracts/product-api.md, "Pasting and dropping files into a message"). */
  async chatFiles(chatId: string | null | undefined): Promise<ChatFilesRoot | null> {
    return chatId ? ((await this.chatFilesOf([chatId])).get(chatId) ?? null) : null;
  }

  /** The same for several chats, by chat: those that have files. */
  async chatFilesOf(chatIds: readonly string[]): Promise<Map<string, ChatFilesRoot>> {
    const ids = [...new Set(chatIds)].filter(isUuid);
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; files_root_id: string }> = await this.dataSource.query(
      `SELECT "id", "files_root_id" FROM "chats" WHERE "id" = ANY($1::uuid[]) AND "files_root_id" IS NOT NULL`,
      [ids],
    );
    return new Map(rows.map((row) => [row.id, { rootId: row.files_root_id, name: chatFilesRootName(row.id) }]));
  }

  /**
   * Where a chat run's step (or approval card) works. A `query_source` or `describe_source` call
   * works in the folder of the source it names, as its person's audience on it; when the source
   * can't be told, in every folder and every source its person can reach (fail closed). Other
   * tools: `rootsForStep`.
   */
  async useOfStep(run: RunRef, tool: { name: string; server: string }, input: unknown): Promise<StepUse> {
    if (isHelperResultTool(tool)) return this.helperResultUse(run, input);
    const skill = run.id ? await this.skillUse(run.id, tool, input) : null;
    if (skill) return skill;
    if (isPluginCallTool(tool)) {
      // A plugin call works in no folder; its account hides it (contracts/chat-sharing.md, "Plugins").
      const plugins = await this.pluginUses.forStep(run, tool, input);
      return { roots: [], sources: null, plugins, ...(plugins.unplaced ? { unplaced: true as const } : {}) };
    }
    if (!isSourceTool(tool)) {
      const { roots, unplaced } = await this.rootsForStep(run, tool, input);
      return { roots, sources: null, ...(unplaced ? { unplaced: true as const } : {}) };
    }
    const teams = await this.teams(run.workspaceId);
    const found = await this.sourceUses.forStep(run, input, new Map(teams.map((team) => [team.id, team.rootId])));
    if (found.rootId) return { roots: [found.rootId], sources: { uses: found.uses, all: found.all } };
    // The source couldn't be told: every folder and every source, and no folder named for it.
    return { roots: await this.runRootsOf(run, teams), sources: { uses: found.uses, all: found.all }, unplaced: true };
  }

  /**
   * A skill step (contracts/skills.md, '"Used skill" steps'): one that names a skill the run was
   * given is placed at that skill's folder (the workspace's own skills are in no folder: every
   * member opens them); list_skills at the folders of every skill the run got. Null for any other
   * step, and for a skill the run wasn't given, which stays unplaced.
   */
  private async skillUse(runId: string, tool: { name: string; server: string }, input: unknown): Promise<StepUse | null> {
    if (tool.server === OTTERFLO_SERVER && tool.name === 'list_skills') {
      const roots = await this.skillPlaces.rootsOf(runId);
      return roots ? { roots, sources: null } : null;
    }
    const name = skillStepName(tool, input);
    if (!name) return null;
    const found = await this.skillPlaces.skillOf(runId, name);
    return found ? { roots: found.rootId ? [found.rootId] : [], sources: null } : null;
  }

  /**
   * A `get_helper_result` step (contracts/chat-sharing.md, "Hidden parts", "Results of the agents a
   * run started"): reading a helper's result counts as using what it used. The helper its input
   * names, by its task's ID; every helper of the run when it names none of them (fail closed,
   * `unplaced`). Nothing for a run that started none: the call found no result to read.
   */
  async helperResultUse(run: RunRef, input: unknown): Promise<StepUse> {
    const named = helperNamed(input);
    const one = run.id && named ? await this.helperUses.ofLead(run.id, named) : null;
    const uses = one?.found ? one : run.id ? await this.helperUses.ofLead(run.id, null) : null;
    if (!uses) return { roots: [], sources: null };
    const unplaced = !one?.found;
    return {
      roots: uses.roots,
      sources: { uses: uses.sources, all: false },
      plugins: { accounts: uses.accounts, unplaced },
      ...(unplaced ? { unplaced: true as const } : {}),
    };
  }

  /**
   * The share roots a chat run's step (or approval card) uses: the places its tool and input
   * name (lib/step-places.ts). It fails closed: whatever can't be pinned to a team folder (no
   * input, an unknown tool, a path, team or task that matches none) counts as every folder the
   * run's person can open now, `unplaced`. A step that works across folders (a search) is every
   * folder too, but placed.
   */
  async rootsForStep(
    run: RunRef,
    tool: { name: string; server: string },
    input: unknown,
  ): Promise<StepRoots> {
    const places = stepPlaces(tool, input);
    // The run's chat's own files count as a folder of their own (a private root), and so does its
    // person's own files when they let the run reach it (`/Private/…`, or `/My files/…` from before).
    const files = !places.everywhere && places.paths.length ? await this.chatFiles(run.chatId) : null;
    const mine = await this.myFilesOfRun(run);
    const shared = await this.sharedRootsOfRun(run);
    const ownTeams: readonly TeamRoot[] = await this.teams(run.workspaceId);
    const teams: readonly TeamRoot[] = [
      ...ownTeams,
      ...(files ? [{ id: files.rootId, name: files.name, key: '', rootId: files.rootId }] : []),
      ...(mine
        ? [
            { id: mine, name: MY_FILES, key: '', rootId: mine },
            { id: mine, name: OLD_MY_FILES, key: '', rootId: mine },
          ]
        : []),
      // `/Shared with you/…`: every item's owner's own files could be the one meant, so all of them count.
      ...shared.map((rootId) => ({ id: rootId, name: SHARED_WITH_YOU, key: '', rootId })),
    ];
    const everywhere = async (unplaced: boolean): Promise<StepRoots> => {
      const roots = await this.rootsOf(run.workspaceId, run.startedBy, ownTeams);
      return { roots: [...roots, ...(mine ? [mine] : []), ...shared], unplaced };
    };
    if (places.everywhere) return everywhere(places.unplaced);
    const roots = new Set<string>();
    // Every team that could be the one meant: if two could, both count.
    for (const path of places.paths) {
      const folder = teamFolderOf(path);
      const matches = folder ? teams.filter((team) => folderKey(team.name) === folderKey(folder)) : [];
      if (!matches.length) return everywhere(true);
      for (const team of matches) roots.add(team.rootId);
      // `/Shared with you/…` also counts the person's own files, which no other reader opens: the
      // item read may be one whose share ended after the run's token was made, so its owner's
      // files aren't among the shares any more, while another sharer's are (security review 2026-12-08).
      if (mine && folder && folderKey(folder) === folderKey(SHARED_WITH_YOU)) roots.add(mine);
    }
    for (const given of places.teams) {
      const wanted = given.trim().replace(/^\/+|\/+$/g, '');
      const matches = teams.filter(
        (team) => team.id === wanted || folderKey(team.name) === folderKey(wanted) || team.key.toLowerCase() === wanted.toLowerCase(),
      );
      if (!matches.length) return everywhere(true);
      for (const team of matches) roots.add(team.rootId);
    }
    for (const taskId of places.taskIds) {
      const folder = await this.tasks.folderOf(run.workspaceId, taskId);
      if (!folder) return everywhere(true);
      roots.add(folder.rootId);
    }
    return { roots: [...roots], unplaced: false };
  }
}

/** The helper a `get_helper_result` step names (its task's ID), or null when its input doesn't say. */
function helperNamed(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true) return null;
  return typeof args.helper === 'string' && args.helper.trim() ? args.helper.trim() : null;
}
