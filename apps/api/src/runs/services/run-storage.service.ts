import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { providerName } from '../../plugins/services/plugin-accounts.service.js';
import { teamFolderOf } from '../../sharing/lib/step-places.js';
import { ownAccountSentence, sharedWriteDetails } from '../../sharing/lib/shared-writes.js';
import { OwnAccountUsesService } from '../../sharing/services/own-account-uses.service.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { User } from '../../users/entities/user.entity.js';
import { chatMapScope } from '../../workspace-map/lib/chat-scope.js';
import type { RootAccess } from '../../workspace-map/lib/view.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { Run } from '../entities/run.entity.js';
import { RunStorageScope } from '../entities/run-storage-scope.entity.js';
import { allows, helperAccounts, helperNarrowing, leadReads, mountsView, narrowingOf, type RunStorageNarrowing, runTokenOptions, teamNarrowing } from '../lib/run-storage.js';

/** A run as its narrowing needs it; a helper's place in its tree too (contracts/agent-swarms.md). */
type NarrowedRun = Pick<Run, 'id' | 'kind' | 'chatId' | 'taskId' | 'workspaceId' | 'startedBy'> & Partial<Pick<Run, 'parentRunId' | 'swarmId'>>;

/** A task run's app accounts, kept from its start: those every member of its team could use. */
export interface RunPluginScope {
  accounts: string[];
  /** The task's team had members besides the run's person when the run started. */
  shared: boolean;
}

/**
 * A run's storage tokens (contracts/access-token.md, "Run tokens"), for the runner: it copies a
 * task run's folder in with them, or lets the run's workspace view use them through its storage
 * proxy (contracts/workspace-view.md, "Runs"). They `list` and `read` what the person can open,
 * narrowed for a task run to what every member of its team could open when it started and in a
 * chat already shared then to what every reader could open, and `write` only on a task run's
 * folder's share root. A task run's app accounts are worked out at the same moment and kept in
 * the same row (contracts/plugins.md, "Task runs").
 */
/** A task run's save-back card, while its storage tokens can't write (RunStorageService.sharedWritesOf). */
export interface SharedWrites {
  title: string;
  details: string;
}

@Injectable()
export class RunStorageService {
  private readonly logger = new Logger(RunStorageService.name);

  constructor(
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(RunStorageScope) private readonly scopes: Repository<RunStorageScope>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly tasks: TasksService,
    private readonly storageAccess: StorageAccessService,
    private readonly shareRoots: ShareRootsService,
    private readonly pluginUses: PluginUsesService,
    private readonly ownAccounts: OwnAccountUsesService,
  ) {}

  /**
   * A storage token for the run's agent, as "<agent> for <person>", with the run's id. It works
   * until the run's last event is stored. Tokens live 10 minutes. `remote`: for the remote runner
   * the run was sent to. One whose last heartbeat says `view: true` (a server or a team's server
   * that mounts the workspace view on its host) gets a server runner's tokens, chat runs included
   * (contracts/run-locations.md, "The workspace's files there"); any other copies a task run's
   * folder in: its share root only, and none for a chat run (`400`).
   */
  async storageToken(runId: string, { remote = false }: { remote?: boolean } = {}): Promise<{ token: string; expiresAt: Date; sharedWrites?: SharedWrites }> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more storage tokens.');
    const user = await this.users.findOneBy({ id: run.startedBy });
    if (!user || !(await this.access.isMember(run.workspaceId, run.startedBy))) {
      throw forbidden("The person this run works for is no longer a member of the workspace, so the run can't act for them.");
    }
    const actor: Actor = { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: run.workspaceId };
    const agent = { id: run.agent.id, name: run.agent.name };
    // Read now, at each token: a runner that stops mounting the view gets folder-only tokens from its next one.
    const copies = remote && !(run.runnerId && (await this.mountsView(run.runnerId)));
    if (copies && run.kind !== 'task') throw invalid('Only task runs work on a workspace folder.');
    if (run.kind === 'task') {
      if (!run.taskId) throw notFound('This run has no task, so it has no folder to work in.');
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
      if (!folder) throw notFound(`${run.taskId}'s file was not found, so the run has no folder to work in.`);
      // A run that used its person's own account writes its folder only once they allow it (its save-back's card).
      const sharedWrites = await this.sharedWritesOf(run, folder.path);
      const options = copies
        ? { onlyRoots: [folder.rootId], writeRoots: sharedWrites ? [] : [folder.rootId] }
        : { ...runTokenOptions(run, { taskRoot: folder.rootId, narrowing: await this.narrowingFor(run, folder) }), ...(sharedWrites ? { writeRoots: [] } : {}) };
      const issued = await this.storageAccess.issue(actor, run.workspaceId, agent, { ...options, runId: run.id });
      if (!allows(issued.roots, folder.rootId, 'read')) throw forbidden(`${displayName(actor)} can no longer reach ${folder.path}.`);
      return { token: issued.token, expiresAt: issued.expiresAt, ...(sharedWrites ? { sharedWrites } : {}) };
    }
    const narrowing = await this.narrowingFor(run);
    const options = runTokenOptions(run, { narrowing });
    const issued = await this.storageAccess.issue(actor, run.workspaceId, agent, { ...options, runId: run.id });
    return { token: issued.token, expiresAt: issued.expiresAt };
  }

  /**
   * The card's words when a task run used its person's own account and nobody has allowed its
   * changes where others read them yet (decided 2026-12-08: sharing someone's private context with
   * others asks first, sharing/lib/shared-writes.ts); null otherwise. While it is set, the run's
   * storage tokens carry no `write`: the runner asks with these words before its save-back
   * (`save_shared`), and a token after the person allows it writes again.
   */
  async sharedWritesOf(run: Pick<Run, 'id' | 'agent'>, folderPath: string): Promise<SharedWrites | null> {
    const used = await this.ownAccounts.ofRun(run.id);
    if (!used.length || (await this.ownAccounts.sharedWritesAllowed(run.id))) return null;
    const place = teamFolderOf(folderPath) ?? folderPath;
    const title = `Save ${run.agent.name}'s changes in ${place}?`;
    return {
      title: title.length > 80 ? `${title.slice(0, 79)}…` : title,
      details: sharedWriteDetails(ownAccountSentence(used, providerName), `Saving them in ${folderPath} would show that to everyone who can open it.`),
    };
  }

  private async mountsView(runnerId: string): Promise<boolean> {
    const rows: Array<{ kind: string | null; personal_user_id: string | null; serves: unknown; revoked_at: Date | null }> = await this.dataSource.query(
      `SELECT "kind", "personal_user_id", "serves", "revoked_at" FROM "runners" WHERE "id" = $1`,
      [runnerId],
    );
    const row = rows[0];
    return mountsView(row ? { kind: row.kind, personalUserId: row.personal_user_id, serves: row.serves, revokedAt: row.revoked_at } : null);
  }

  /**
   * A run's narrowing, worked out the first time it is asked for (the runner reading the run's
   * context, or asking for its first token, or the run's first plugin call) and kept with the run.
   * A chat run: in a chat already shared then, the share roots every reader could open (the
   * workspace map's rule, chat-scope.ts). A task run: the share roots every member of its task's
   * team could open, the team being the one whose folder holds the task (`taskFolder`, else looked
   * up), and the app accounts every member could use (contracts/plugins.md, "Task runs"); a helper
   * keeps to its lead's too (`leadReach`). Null when there is nothing to work it out from yet (a
   * task whose file is gone).
   */
  async narrowingFor(run: NarrowedRun, taskFolder?: { rootId: string; path: string }): Promise<RunStorageNarrowing | null> {
    const kept = await this.scopes.findOneBy({ runId: run.id });
    if (kept) return { shared: kept.shared, roots: kept.roots };
    let narrowing: RunStorageNarrowing;
    let pluginAccounts: string[] | null = null;
    if (run.kind === 'task') {
      const folder = taskFolder ?? (run.taskId ? await this.tasks.folderOf(run.workspaceId, run.taskId) : null);
      if (!folder) return null;
      const members = await this.teamMembers(run.workspaceId, folder.rootId);
      // A root no team owns: the run reads its own folder only, and uses no account.
      narrowing = members ? teamNarrowing(run.startedBy, members) : { shared: false, roots: [] };
      pluginAccounts = members ? await this.pluginUses.forTaskRun(run.workspaceId, folder, [run.startedBy, ...members.map((member) => member.userId)], run.startedBy) : [];
      // A helper never reads or uses more than its lead could: both narrowings, both account sets (contracts/access-token.md, "Run tokens").
      if (run.parentRunId || run.swarmId) {
        const lead = await this.leadReach(run);
        narrowing = helperNarrowing(narrowing, lead.roots);
        pluginAccounts = helperAccounts(pluginAccounts, lead.accounts);
      }
    } else {
      const readers = run.chatId ? await this.chatReaders(run.workspaceId, run.chatId) : [];
      narrowing = narrowingOf(chatMapScope(run.startedBy, readers));
    }
    // Two first asks at once: the first one stored wins.
    await this.scopes
      .createQueryBuilder()
      .insert()
      .values({ runId: run.id, shared: narrowing.shared, roots: narrowing.roots, pluginAccounts })
      .orIgnore()
      .execute();
    const stored = await this.scopes.findOneBy({ runId: run.id });
    return stored ? { shared: stored.shared, roots: stored.roots } : narrowing;
  }

  /**
   * A task run's app accounts, kept from its start (worked out now, with its folders, when nothing
   * asked before): those every member of its task's team could use then. Null for a chat run. A
   * task whose file is gone uses none. A task run's row from before the column gets its set now.
   */
  async pluginScopeFor(run: NarrowedRun): Promise<RunPluginScope | null> {
    if (run.kind !== 'task') return null;
    let kept = await this.scopes.findOneBy({ runId: run.id });
    if (!kept) {
      await this.narrowingFor(run);
      kept = await this.scopes.findOneBy({ runId: run.id });
    }
    if (!kept) return { accounts: [], shared: true };
    if (!kept.pluginAccounts) {
      const now = await this.pluginAccountsNow(run);
      await this.dataSource.query(`UPDATE "run_storage_scopes" SET "plugin_accounts" = $2 WHERE "run_id" = $1 AND "plugin_accounts" IS NULL`, [run.id, now ?? []]);
      kept = await this.scopes.findOneBy({ runId: run.id });
    }
    return { accounts: kept?.pluginAccounts ?? [], shared: kept?.shared ?? true };
  }

  /**
   * The app accounts every member of a task run's team could use now, with the task's folder and
   * its team as they are now: for a write card allowed after its hold (contracts/plugins.md,
   * "Waiting actions"). Null for a chat run, or a task whose file or team is gone.
   */
  async pluginAccountsNow(run: Pick<Run, 'kind' | 'taskId' | 'workspaceId' | 'startedBy'>): Promise<string[] | null> {
    if (run.kind !== 'task' || !run.taskId) return null;
    const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
    if (!folder) return null;
    const members = await this.teamMemberIds(run.workspaceId, folder.rootId);
    if (!members) return null;
    return this.pluginUses.forTaskRun(run.workspaceId, folder, [run.startedBy, ...members], run.startedBy);
  }

  /**
   * What a helper's lead may read and use (contracts/agent-swarms.md, "Access and privacy"): a lead
   * run's narrowing (a task lead's own folder with it) and its usable accounts: a task lead's set, a
   * chat lead's what its person could use in a chat run. A local agent's helper has no lead run: it
   * reads what its person can, and uses what they could use as an agent over MCP, as a chat run
   * would. A lead run that is gone leaves the helper its own folder and no accounts.
   */
  private async leadReach(run: NarrowedRun): Promise<{ roots: string[] | null; accounts: string[] }> {
    if (!run.parentRunId) return { roots: null, accounts: await this.pluginUses.usable(run.workspaceId, run.startedBy) };
    const lead = isUuid(run.parentRunId) ? await this.runs.findOneBy({ id: run.parentRunId }) : null;
    if (!lead) return { roots: [], accounts: [] };
    if (lead.kind === 'task') {
      const folder = lead.taskId ? await this.tasks.folderOf(lead.workspaceId, lead.taskId) : null;
      const narrowing = folder ? await this.narrowingFor(lead, folder) : null;
      const scope = await this.pluginScopeFor(lead);
      return { roots: narrowing && folder ? leadReads(narrowing, folder.rootId) : [], accounts: scope?.accounts ?? [] };
    }
    const narrowing = await this.narrowingFor(lead);
    return { roots: narrowing ? leadReads(narrowing, null) : [], accounts: await this.pluginUses.usable(lead.workspaceId, lead.startedBy) };
  }

  /** Works out a run's narrowing when its context is read. Never fails the read. */
  async atStart(runId: string): Promise<void> {
    try {
      const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
      if (run && !run.finishedAt) await this.narrowingFor(run);
    } catch (error) {
      this.logger.warn(`Run ${runId}: its storage narrowing waits for its first token: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * The members of the team whose folder is `rootId`, each still in the workspace, with what each
   * can open: every member of the workspace for General, else the team's own members. Null for a
   * root no team owns.
   */
  private async teamMembers(workspaceId: string, rootId: string): Promise<Array<{ userId: string; access: RootAccess }> | null> {
    const ids = await this.teamMemberIds(workspaceId, rootId);
    if (!ids) return null;
    return Promise.all(ids.map(async (userId) => ({ userId, access: await this.shareRoots.accessOf(workspaceId, userId) })));
  }

  /** The ids of the members of the team whose folder is `rootId`, each still in the workspace; null for a root no team owns. */
  private async teamMemberIds(workspaceId: string, rootId: string): Promise<string[] | null> {
    const teams: Array<{ id: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT "id", "is_general" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2`,
      [workspaceId, rootId],
    );
    const team = teams[0];
    if (!team) return null;
    const rows: Array<{ user_id: string }> = team.is_general
      ? await this.dataSource.query(`SELECT "user_id" FROM "workspace_members" WHERE "workspace_id" = $1`, [workspaceId])
      : await this.dataSource.query(
          `SELECT tm."user_id" FROM "team_members" tm
           WHERE tm."team_id" = $1
             AND EXISTS (SELECT 1 FROM "workspace_members" wm WHERE wm."workspace_id" = $2 AND wm."user_id" = tm."user_id")`,
          [team.id, workspaceId],
        );
    return rows.map((row) => row.user_id);
  }

  /** A chat's readers now: its creator and its members, each still in the workspace, with what each can open. */
  private async chatReaders(workspaceId: string, chatId: string) {
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT x."user_id" FROM (
         SELECT "created_by" AS "user_id" FROM "chats" WHERE "id" = $1
         UNION SELECT "user_id" FROM "chat_members" WHERE "chat_id" = $1
       ) x
       WHERE EXISTS (SELECT 1 FROM "workspace_members" wm WHERE wm."workspace_id" = $2 AND wm."user_id" = x."user_id")`,
      [chatId, workspaceId],
    );
    return Promise.all(rows.map(async (row) => ({ userId: row.user_id, access: await this.shareRoots.accessOf(workspaceId, row.user_id) })));
  }
}
