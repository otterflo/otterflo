import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, IsNull, Like, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { machineIdOf } from '../../machines/lib/anthropic-tokens.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import { ACTIVE_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { ChatReadersService } from '../../sharing/services/chat-readers.service.js';
import { parseTaskId } from '../../tasks/lib/task-file.js';
import { namedTaskWorkspace, onlyWorkspace } from '../../tasks/lib/task-workspace.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { User } from '../../users/entities/user.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { SessionDto, SessionStateReportDto } from '../dto/sessions.dto.js';
import { AgentSession } from '../entities/agent-session.entity.js';
import { expiresAt, reportChanges, runnerReport, SESSIONS_ENDED_KEY, type SessionEndReason, sessionFor, sessionKey } from '../lib/session-types.js';

/** What a run's context carries about its session (contracts/agent-runs.md, "Runner protocol"). */
export interface SessionRef {
  id: string;
  key: string;
}

/** Sessions the sweep looks at, at most, for each reason. */
const SWEEP_BATCH = 200;

/**
 * Sessions (contracts/agent-runs.md, "Sessions"): the API finds or makes a run's session as it
 * creates the run, ends sessions (Start fresh, a deleted chat or task, lost access, a new folder)
 * and tells the runner through `otterflo:sessions:ended`, and keeps what the runner reports.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);
  private readonly ttlMs: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(AgentSession) private readonly sessions: Repository<AgentSession>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly redis: RedisService,
    private readonly tasks: TasksService,
    private readonly readers: ChatReadersService,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    @InjectEnv() env: Env,
  ) {
    this.ttlMs = env.SESSION_TTL_HOURS * 3_600_000;
  }

  // --- runs ----------------------------------------------------------------------------------

  /**
   * Finds or makes the session of a run just saved, in its transaction, and sets the run's
   * `sessionId`. A run sent to a remote runner has none. A task run whose folder (path or share
   * root) differs from the live session's, or a session unused for SESSION_TTL_HOURS, starts over.
   */
  async attach(run: Run, manager: EntityManager = this.dataSource.manager): Promise<string | null> {
    if (run.runnerId) return null;
    const key = sessionKey({ ...run, machineId: machineIdOf(run.sandbox) });
    if (!key) return null;
    const found = run.kind === 'task' && run.taskId ? await this.tasks.folderOf(run.workspaceId, run.taskId) : null;
    const folder = found ? { path: found.path, rootId: found.rootId } : null;
    const live = await manager.findOne(AgentSession, { where: { key, endedAt: IsNull() } });
    const choice = sessionFor(live, folder, new Date(), this.ttlMs);
    const agent = { id: run.agent.id, name: run.agent.name };
    let id: string;
    if (live && choice === 'reuse') {
      await manager.update(AgentSession, { id: live.id }, { lastRunId: run.id, lastUsedAt: () => 'now()', agent } as never);
      id = live.id;
    } else {
      if (live && (choice === 'expired' || choice === 'folder_changed')) await this.end(live.id, choice, manager);
      const created = await manager.save(
        manager.create(AgentSession, {
          workspaceId: run.workspaceId,
          kind: run.kind,
          key,
          chatId: run.kind === 'chat' ? run.chatId : null,
          taskId: run.kind === 'task' ? run.taskId : null,
          userId: run.startedBy,
          agent,
          folder: folder?.path ?? null,
          rootId: folder?.rootId ?? null,
          state: 'resuming',
          lastRunId: run.id,
        }),
      );
      id = created.id;
    }
    await manager.update(Run, { id: run.id }, { sessionId: id });
    run.sessionId = id;
    return id;
  }

  /** The session a run's context names, or null. */
  async refOf(sessionId: string | null | undefined): Promise<SessionRef | null> {
    if (!sessionId) return null;
    const session = await this.sessions.findOne({ where: { id: sessionId }, select: { id: true, key: true } });
    return session ? { id: session.id, key: session.key } : null;
  }

  /** A run ended: its session, if it is still the session's last run, counts as used now. Safe to repeat. */
  async touchRun(runId: string): Promise<void> {
    await this.sessions.update({ lastRunId: runId, endedAt: IsNull() }, { lastUsedAt: () => 'now()' } as never);
  }

  // --- ending --------------------------------------------------------------------------------

  /**
   * Ends a live session, and tells the runner (`otterflo:sessions:ended`) so it removes the
   * sandbox. True when this call ended it. Redis being down only delays the sandbox's removal: a
   * new session id for the key tells the runner too.
   */
  async end(sessionId: string, reason: SessionEndReason, manager: EntityManager = this.dataSource.manager, tell = true): Promise<boolean> {
    const result = await manager.update(
      AgentSession,
      { id: sessionId, endedAt: IsNull() },
      { state: 'gone', endedAt: () => 'now()', endReason: reason } as never,
    );
    const ended = (result.affected ?? 0) > 0;
    if (ended && tell) await this.tellRunner([sessionId]);
    return ended;
  }

  /** Ends every live session of a person in a workspace: they left it, or were removed. */
  async endPerson(workspaceId: string, userId: string): Promise<number> {
    const live = await this.sessions.find({ where: { workspaceId, userId, endedAt: IsNull() }, select: { id: true } });
    return this.endAll(
      live.map((session) => session.id),
      'access_lost',
    );
  }

  /** Ends every live session on a person's cloud machine: it went (`machine_gone`). */
  async endMachine(machineId: string): Promise<number> {
    if (!isUuid(machineId)) return 0;
    const live = await this.sessions.find({ where: { key: Like(`machine:${machineId.toLowerCase()}:%`), endedAt: IsNull() }, select: { id: true } });
    return this.endAll(
      live.map((session) => session.id),
      'machine_gone',
    );
  }

  private async endAll(ids: string[], reason: SessionEndReason): Promise<number> {
    const ended: string[] = [];
    for (const id of ids) if (await this.end(id, reason, this.dataSource.manager, false)) ended.push(id);
    await this.tellRunner(ended);
    return ended.length;
  }

  private async tellRunner(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const now = Date.now();
    try {
      await this.redis.client.zadd(SESSIONS_ENDED_KEY, ...ids.flatMap((id) => [now, id]));
    } catch (error) {
      this.logger.warn(`Could not tell the runners that ${ids.length} session(s) ended: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // --- the runner's reports ------------------------------------------------------------------

  /**
   * What became of a session's sandbox, from the runner. An ended session stays ended; `gone`
   * ends a live one with the runner's reason (`expired`, `sandbox_lost`).
   */
  /**
   * A storage token for a live task session (contracts/agent-runs.md, "Paused cap"): the runner
   * saves an evicted sandbox's unsaved edits with it. Its person, as "<agent> for <person>" (the
   * session's last agent), for the share root of its folder only. Unlike a run's token
   * (contracts/access-token.md, "Run tokens"), it reaches no other root.
   */
  async storageToken(sessionId: string): Promise<{ token: string; expiresAt: Date }> {
    const session = isUuid(sessionId) ? await this.sessions.findOneBy({ id: sessionId, endedAt: IsNull() }) : null;
    if (!session) throw notFound('Session not found.');
    if (session.kind !== 'task' || !session.rootId) throw invalid("A chat's session holds no folder.");
    const user = await this.users.findOneBy({ id: session.userId });
    if (!user || !(await this.access.isMember(session.workspaceId, session.userId))) {
      throw forbidden("The person this session works for is no longer a member of the workspace, so it can't act for them.");
    }
    const actor: Actor = { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: session.workspaceId };
    const access = await this.storageAccess.issue(actor, session.workspaceId, session.agent, {
      onlyRoots: [session.rootId],
      runId: session.lastRunId ?? undefined,
    });
    if (!Object.keys(access.roots).length) throw forbidden(`${displayName(actor)} can no longer reach ${session.folder ?? 'the folder'}.`);
    return { token: access.token, expiresAt: access.expiresAt };
  }

  async report(sessionId: string, body: SessionStateReportDto): Promise<void> {
    if (!isUuid(sessionId)) throw notFound('Session not found.');
    const checked = runnerReport(body.state, body.reason);
    const session = await this.sessions.findOne({ where: { id: sessionId }, select: { id: true, endedAt: true, state: true, sandboxId: true } });
    if (!session || !checked) throw notFound('Session not found.');
    if (session.endedAt) return;
    if (checked.state === 'gone') {
      // The runner removed the sandbox itself: nothing to tell it.
      await this.end(sessionId, checked.reason ?? 'sandbox_lost', this.dataSource.manager, false);
      return;
    }
    // The same state again moves nothing, so `stateSince` stays when the state began.
    if (!reportChanges(session, { state: checked.state, sandboxId: body.sandboxId })) return;
    await this.sessions.update(
      { id: sessionId, endedAt: IsNull() },
      { state: checked.state, ...(body.sandboxId !== undefined ? { sandboxId: body.sandboxId ?? null } : {}) } as never,
    );
  }

  // --- a person's own session ----------------------------------------------------------------

  /** The caller's session in a chat, where their latest run there went (Otterflo cloud or their cloud machine). */
  async forChat(actor: Actor, chatId: string): Promise<SessionDto | null> {
    const keys = await this.chatKeys(actor, chatId);
    return this.liveDto(keys.latest);
  }

  /** Start fresh in a chat: the caller's sessions there end (in Otterflo cloud and on their machine), and their sandboxes go. */
  async dropChat(actor: Actor, chatId: string): Promise<void> {
    await this.drop((await this.chatKeys(actor, chatId)).all);
  }

  async forTask(actor: Actor, taskId: string, workspaceId?: string): Promise<SessionDto | null> {
    return this.liveDto((await this.taskKeys(actor, taskId, workspaceId)).latest);
  }

  async dropTask(actor: Actor, taskId: string, workspaceId?: string): Promise<void> {
    await this.drop((await this.taskKeys(actor, taskId, workspaceId)).all);
  }

  /**
   * The caller's session keys in a chat: `latest`, where their latest run there went (Otterflo
   * cloud, or their cloud machine); `all`, every live one of theirs there, for Start fresh.
   */
  private async chatKeys(actor: Actor, chatId: string): Promise<{ latest: string; all: string[] }> {
    const missing = notFound('Chat not found.');
    const found = await this.readers.find(chatId, actor.userId);
    if (!found?.access) throw missing;
    if (!(await this.access.isMember(found.chat.workspaceId, actor.userId))) throw missing;
    const run = { kind: 'chat' as const, workspaceId: found.chat.workspaceId, chatId: found.chat.id, taskId: null, startedBy: actor.userId };
    const latest = await this.runs.findOne({ where: { chatId: found.chat.id, startedBy: actor.userId }, order: { createdAt: 'DESC' }, select: { id: true, sandbox: true } });
    return this.keysOf(run, latest?.sandbox ?? null, { chatId: found.chat.id });
  }

  private async taskKeys(actor: Actor, taskId: string, workspaceId?: string): Promise<{ latest: string; all: string[] }> {
    const workspace = namedTaskWorkspace(actor, workspaceId) ?? onlyWorkspace(await this.access.workspaceIdsOf(actor.userId, 2));
    if (!(await this.tasks.canSeeRuns(actor, workspace, taskId))) throw notFound('Task not found.');
    // The ID as runs spell it (`MKT-12`): what their sessions' keys were made with.
    const id = parseTaskId(taskId)?.id;
    if (!id) throw notFound('Task not found.');
    const run = { kind: 'task' as const, workspaceId: workspace, chatId: null, taskId: id, startedBy: actor.userId };
    const latest = await this.runs.findOne({ where: { workspaceId: workspace, taskId: id, startedBy: actor.userId }, order: { createdAt: 'DESC' }, select: { id: true, sandbox: true } });
    return this.keysOf(run, latest?.sandbox ?? null, { workspaceId: workspace, taskId: id });
  }

  private async keysOf(
    run: { kind: 'chat' | 'task'; workspaceId: string; chatId: string | null; taskId: string | null; startedBy: string },
    latestSandbox: unknown,
    where: { chatId?: string; workspaceId?: string; taskId?: string },
  ): Promise<{ latest: string; all: string[] }> {
    const cloud = sessionKey(run)!;
    const latest = sessionKey({ ...run, machineId: machineIdOf(latestSandbox) })!;
    const onMachines = await this.sessions.find({ where: { ...where, kind: run.kind, userId: run.startedBy, key: Like('machine:%'), endedAt: IsNull() }, select: { key: true } });
    return { latest, all: [...new Set([cloud, latest, ...onMachines.map((session) => session.key)])] };
  }

  private async liveDto(key: string): Promise<SessionDto | null> {
    const session = await this.sessions.findOne({ where: { key, endedAt: IsNull() } });
    return session ? this.toDto(session) : null;
  }

  private async drop(keys: string[]): Promise<void> {
    const sessions = await this.sessions.find({ where: { key: In(keys), endedAt: IsNull() }, select: { id: true } });
    if (!sessions.length) return;
    if (await this.runs.exists({ where: { sessionId: In(sessions.map((session) => session.id)), status: In([...ACTIVE_RUN_STATUSES]) } })) {
      throw conflict('A run is still working in this session. Wait for it to finish, or stop it, then start fresh.');
    }
    for (const session of sessions) await this.end(session.id, 'start_fresh');
  }

  async toDto(session: AgentSession): Promise<SessionDto> {
    const user = await this.users.findOne({ where: { id: session.userId }, select: { id: true, name: true, email: true } });
    return {
      id: session.id,
      workspaceId: session.workspaceId,
      kind: session.kind,
      chatId: session.chatId,
      taskId: session.taskId,
      person: { userId: session.userId, name: user ? user.name?.trim() || user.email : '' },
      state: session.state,
      agent: { id: session.agent.id, name: session.agent.name },
      folder: session.folder,
      lastRunId: session.lastRunId,
      lastUsedAt: session.lastUsedAt,
      stateSince: session.updatedAt,
      expiresAt: expiresAt(session, this.ttlMs),
      createdAt: session.createdAt,
      endedAt: session.endedAt,
      endReason: session.endReason,
    };
  }

  // --- the sweep -----------------------------------------------------------------------------

  /**
   * Ends live sessions whose chat or task is gone (`deleted`), and those whose person can no
   * longer open them (`access_lost`): out of the workspace, a chat no longer shared with them, or
   * a task folder whose team they left. Returns how many ended, by reason.
   */
  async sweep(): Promise<{ deleted: number; accessLost: number }> {
    const ids = async (sql: string): Promise<string[]> =>
      ((await this.dataSource.query(`${sql} LIMIT ${SWEEP_BATCH}`)) as Array<{ id: string }>).map((row) => row.id);
    const deleted = [
      ...(await ids(
        `SELECT s."id" FROM "agent_sessions" s WHERE s."ended_at" IS NULL AND s."kind" = 'chat'
         AND NOT EXISTS (SELECT 1 FROM "chats" c WHERE c."id" = s."chat_id")`,
      )),
      ...(await ids(
        `SELECT s."id" FROM "agent_sessions" s WHERE s."ended_at" IS NULL AND s."kind" = 'task'
         AND NOT EXISTS (SELECT 1 FROM "task_index" t WHERE t."workspace_id" = s."workspace_id" AND t."task_id" = s."task_id")`,
      )),
    ];
    const lost = [
      ...(await ids(
        `SELECT s."id" FROM "agent_sessions" s WHERE s."ended_at" IS NULL
         AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = s."workspace_id" AND m."user_id" = s."user_id")`,
      )),
      ...(await ids(
        `SELECT s."id" FROM "agent_sessions" s JOIN "chats" c ON c."id" = s."chat_id"
         WHERE s."ended_at" IS NULL AND s."kind" = 'chat' AND c."created_by" <> s."user_id"
         AND NOT EXISTS (SELECT 1 FROM "chat_members" cm WHERE cm."chat_id" = c."id" AND cm."user_id" = s."user_id")`,
      )),
      ...(await ids(
        `SELECT s."id" FROM "agent_sessions" s WHERE s."ended_at" IS NULL AND s."kind" = 'task' AND s."root_id" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = s."workspace_id" AND m."user_id" = s."user_id" AND m."role" IN ('owner', 'admin'))
         AND NOT EXISTS (SELECT 1 FROM "teams" t WHERE t."workspace_id" = s."workspace_id" AND t."root_id" = s."root_id"
           AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = s."user_id")))`,
      )),
    ];
    const deletedSet = new Set(deleted);
    return {
      deleted: await this.endAll([...deletedSet], 'deleted'),
      accessLost: await this.endAll(
        [...new Set(lost)].filter((id) => !deletedSet.has(id)),
        'access_lost',
      ),
    };
  }
}
