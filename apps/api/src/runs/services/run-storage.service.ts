import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { User } from '../../users/entities/user.entity.js';
import { chatMapScope } from '../../workspace-map/lib/chat-scope.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { Run } from '../entities/run.entity.js';
import { RunStorageScope } from '../entities/run-storage-scope.entity.js';
import { allows, narrowingOf, type RunStorageNarrowing, runTokenOptions } from '../lib/run-storage.js';

/**
 * A run's storage tokens (contracts/access-token.md, "Run tokens"), for the runner: it copies a
 * task run's folder in with them, or lets the run's workspace view use them through its storage
 * proxy (contracts/workspace-view.md, "Runs"). They `list` and `read` what the person can open,
 * narrowed in a chat already shared when the run started, and `write` only on a task run's
 * folder's share root.
 */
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
  ) {}

  /**
   * A storage token for the run's agent, as "<agent> for <person>", with the run's id. It works
   * until the run's last event is stored. Tokens live 10 minutes. `remote`: for the remote runner
   * the run was sent to, which never mounts the view: a task run's folder's share root only, as
   * before, and none for a chat run (`400`).
   */
  async storageToken(runId: string, { remote = false }: { remote?: boolean } = {}): Promise<{ token: string; expiresAt: Date }> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more storage tokens.');
    const user = await this.users.findOneBy({ id: run.startedBy });
    if (!user || !(await this.access.isMember(run.workspaceId, run.startedBy))) {
      throw forbidden("The person this run works for is no longer a member of the workspace, so the run can't act for them.");
    }
    const actor: Actor = { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: run.workspaceId };
    const agent = { id: run.agent.id, name: run.agent.name };
    if (remote && run.kind !== 'task') throw invalid('Only task runs work on a workspace folder.');
    if (run.kind === 'task') {
      if (!run.taskId) throw notFound('This run has no task, so it has no folder to work in.');
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
      if (!folder) throw notFound(`${run.taskId}'s file was not found, so the run has no folder to work in.`);
      const options = remote ? { onlyRoots: [folder.rootId], writeRoots: [folder.rootId] } : runTokenOptions(run, { taskRoot: folder.rootId });
      const issued = await this.storageAccess.issue(actor, run.workspaceId, agent, { ...options, runId: run.id });
      if (!allows(issued.roots, folder.rootId, 'read')) throw forbidden(`${displayName(actor)} can no longer reach ${folder.path}.`);
      return { token: issued.token, expiresAt: issued.expiresAt };
    }
    const narrowing = await this.narrowingFor(run);
    const options = runTokenOptions(run, { narrowing });
    const issued = await this.storageAccess.issue(actor, run.workspaceId, agent, { ...options, runId: run.id });
    return { token: issued.token, expiresAt: issued.expiresAt };
  }

  /**
   * A chat run's narrowing, worked out the first time it is asked for (the runner reading the
   * run's context, or asking for its first token) and kept with the run: in a chat already shared
   * then, the share roots every reader could open (the workspace map's rule, chat-scope.ts).
   * Null for a task run.
   */
  async narrowingFor(run: Pick<Run, 'id' | 'kind' | 'chatId' | 'workspaceId' | 'startedBy'>): Promise<RunStorageNarrowing | null> {
    if (run.kind !== 'chat') return null;
    const kept = await this.scopes.findOneBy({ runId: run.id });
    if (kept) return { shared: kept.shared, roots: kept.roots };
    const readers = run.chatId ? await this.chatReaders(run.workspaceId, run.chatId) : [];
    const narrowing = narrowingOf(chatMapScope(run.startedBy, readers));
    // Two first asks at once: the first one stored wins.
    await this.scopes
      .createQueryBuilder()
      .insert()
      .values({ runId: run.id, shared: narrowing.shared, roots: narrowing.roots })
      .orIgnore()
      .execute();
    const stored = await this.scopes.findOneBy({ runId: run.id });
    return stored ? { shared: stored.shared, roots: stored.roots } : narrowing;
  }

  /** Works out a run's narrowing when its context is read, if it is a chat run. Never fails the read. */
  async atStart(runId: string): Promise<void> {
    try {
      const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
      if (run && !run.finishedAt) await this.narrowingFor(run);
    } catch (error) {
      this.logger.warn(`Run ${runId}: its storage narrowing waits for its first token: ${error instanceof Error ? error.message : String(error)}`);
    }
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
