import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, QueryFailedError, type Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { scopeKey } from '../../secrets/lib/secret-rules.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { CreateRepoMountDto, RepoMountDto, TaskBranchDto, UpdateRepoMountDto } from '../dto/github.dto.js';
import type { MountStatus, MountStatusReason, PullRequestState, WatchStop } from '../lib/github-types.js';
import { watchView } from '../lib/watch.js';
import { GithubInstallation } from '../entities/github-installation.entity.js';
import { RepoMount } from '../entities/repo-mount.entity.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../lib/github-provider.js';
import { type MountEntry, readMountEntries } from '../lib/mount-entries.js';
import { isAtOrInside, isRepoName, MountPathError, mountHolding, nests, parseMountPath, relativeTo } from '../lib/mount-paths.js';

export type { MountEntry };
import { providerProblem } from '../lib/provider-errors.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { RepoInfoService } from './repo-info.service.js';

interface TeamRow {
  id: string;
  name: string;
  rootId: string;
  /** General, or a team the caller is in. */
  member: boolean;
}

/** The caller's role and teams in a workspace. */
interface Viewer {
  role: WorkspaceRole;
  teams: Map<string, TeamRow>;
}

const canRead = (viewer: Viewer, teamId: string) => viewer.role !== 'member' || !!viewer.teams.get(teamId)?.member;

/**
 * Repo mounts (contracts/github.md, "Repo mounts"): owners and admins mount and unmount; people
 * who can read a mount's team folder see and use it. Inside a repo folder git owns the files:
 * `refusal` says so to Otterflo's file tools.
 */
@Injectable()
export class RepoMountsService {
  private readonly logger = new Logger(RepoMountsService.name);

  constructor(
    @InjectRepository(RepoMount) private readonly mounts: Repository<RepoMount>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly installations: GithubInstallationsService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly storageInternal: StorageInternalClient,
    private readonly tasks: TasksService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly agentFiles: AgentFilesNotifier,
    private readonly info: RepoInfoService,
  ) {}

  /** The repos a run gets: GithubRunsService's rule, which it hands over at start (it depends on this service). None until then. */
  private runMounts: (run: Run) => Promise<MountEntry[]> = async () => [];

  useRunMounts(rule: (run: Run) => Promise<MountEntry[]>): void {
    this.runMounts = rule;
  }

  // --- reading ---------------------------------------------------------------------------------

  private async teams(workspaceId: string, userId: string | null): Promise<Map<string, TeamRow>> {
    const rows: Array<{ id: string; name: string; root_id: string; member: boolean }> = await this.dataSource.query(
      `SELECT t."id", t."name", t."root_id",
              (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2)) AS "member"
       FROM "teams" t WHERE t."workspace_id" = $1`,
      [workspaceId, userId ?? '00000000-0000-0000-0000-000000000000'],
    );
    return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, rootId: row.root_id, member: row.member }]));
  }

  private async viewer(actor: Actor, workspaceId: string): Promise<Viewer> {
    const { role } = await this.access.membership(actor, workspaceId);
    return { role, teams: await this.teams(workspaceId, actor.userId) };
  }

  /** Every mount of a workspace, with its path: for runs, the MCP guard and the workspace map. */
  forWorkspace(workspaceId: string): Promise<MountEntry[]> {
    return readMountEntries(this.dataSource, workspaceId);
  }

  /** The mounts at or inside a folder of one share root: a task run's repos. */
  async inFolder(workspaceId: string, rootId: string, folderPath: string): Promise<MountEntry[]> {
    return (await this.forWorkspace(workspaceId)).filter((mount) => mount.rootId === rootId && isAtOrInside(mount.path, folderPath));
  }

  /**
   * Why Otterflo's file tools can't write `path`: it is inside a repo folder, where git owns the
   * files. `checkout` is where the run's checkout of that folder is, when the caller is a run.
   */
  async refusal(workspaceId: string, path: string, checkout?: (mountPath: string) => string | null | Promise<string | null>): Promise<string | null> {
    const mount = mountHolding(path, await this.forWorkspace(workspaceId));
    if (!mount) return null;
    const where = await checkout?.(mount.path);
    const intro = `${mount.path} is the GitHub repo ${mount.repo}. Git owns the files there, so Otterflo doesn't save them as versions.`;
    return where
      ? `${intro} Change them in your checkout at ${where}, commit, and they leave as a pull request.`
      : `${intro} Change them in a git checkout of ${mount.repo} and push.`;
  }

  /**
   * `refusal` for an MCP caller: a task run is pointed to its checkout inside `/workspace`, where
   * the run has it: the mount's path relative to its folder copied in, or with the workspace view
   * (its `run.started` says `workspaceView`) the mount's own workspace path under the view's mount
   * (contracts/github.md, "Repo mounts"); anyone else to a git checkout of their own.
   */
  async refusalFor(workspaceId: string, path: string, run: Run | null): Promise<string | null> {
    // A chat run's checkouts are at each repo's own path under /workspace: its folder is the
    // workspace's top (contracts/github.md, "Chats"), copied in or with the view alike. It has every
    // repo it gets checked out, a branch made there or not yet.
    if (run?.kind === 'chat' && run.chatId && isUuid(run.chatId)) {
      return this.refusal(workspaceId, path, async (mountPath) => ((await this.runMounts(run)).some((mount) => mount.path === mountPath) ? `/workspace${mountPath}` : null));
    }
    const folder = run?.kind === 'task' && run.taskId ? await this.tasks.folderOf(run.workspaceId, run.taskId) : null;
    const view = folder && run ? await this.mountsView(run.id) : false;
    return this.refusal(workspaceId, path, (mountPath) => {
      if (!folder || !isAtOrInside(mountPath, folder.path)) return null;
      if (view) return `/workspace${mountPath}`;
      const inside = relativeTo(mountPath, folder.path);
      return inside === null ? null : ['/workspace', inside].filter(Boolean).join('/');
    });
  }

  /** Whether the run's sandbox mounts the workspace view, as its runner said in `run.started`. */
  private async mountsView(runId: string): Promise<boolean> {
    if (!isUuid(runId)) return false;
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.started' AND "data"->>'workspaceView' = 'true' LIMIT 1`,
      [runId],
    );
    return rows.length > 0;
  }

  async list(actor: Actor, workspaceId: string, teamId?: string): Promise<RepoMountDto[]> {
    const viewer = await this.viewer(actor, workspaceId);
    const mounts = await this.mounts.find({ where: { workspaceId, ...(teamId && isUuid(teamId) ? { teamId } : {}) }, relations: { creator: true } });
    const installation = await this.installations.forWorkspace(workspaceId);
    return mounts
      .filter((mount) => canRead(viewer, mount.teamId))
      .flatMap((mount) => this.toDto(mount, viewer.teams, installation) ?? [])
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** A mount the caller can see: 404 when they can't read its folder, as for sources they can't see. */
  async get(actor: Actor, mountId: string): Promise<RepoMountDto> {
    const { mount, viewer } = await this.load(actor, mountId);
    if (!canRead(viewer, mount.teamId)) throw notFound('Repo not found.');
    return this.toDto(mount, viewer.teams, await this.installations.forWorkspace(mount.workspaceId))!;
  }

  private async load(actor: Actor, mountId: string): Promise<{ mount: RepoMount; viewer: Viewer }> {
    const missing = notFound('Repo not found.');
    if (!isUuid(mountId)) throw missing;
    const mount = await this.mounts.findOne({ where: { id: mountId }, relations: { creator: true } });
    if (!mount) throw missing;
    const viewer = await this.viewer(actor, mount.workspaceId).catch(() => {
      throw missing;
    });
    return { mount, viewer };
  }

  private toDto(mount: RepoMount, teams: Map<string, TeamRow>, installation: GithubInstallation | null): RepoMountDto | null {
    const team = teams.get(mount.teamId);
    if (!team) return null;
    const names = mount.subpath.split('/');
    return {
      kind: 'repo',
      id: mount.id,
      workspaceId: mount.workspaceId,
      teamId: mount.teamId,
      path: `/${team.name}/${mount.subpath}`,
      subpath: mount.subpath,
      name: names[names.length - 1]!,
      repo: mount.repo,
      defaultBranch: mount.defaultBranch,
      installationId: mount.installationId,
      private: mount.private,
      ...mountStatus(installation, mount),
      createdBy: mount.creator ? { userId: mount.creator.id, name: displayName(mount.creator) } : null,
      createdAt: mount.createdAt,
      summary: mount.summary ?? null,
      summarySource: mount.summarySource ?? null,
      description: mount.description ?? null,
      languages: mount.languages ?? [],
      readme: mount.readme ?? null,
      infoAt: mount.infoAt ?? null,
    };
  }

  // --- what GitHub says about it (contracts/github.md, "Repo info") ------------------------------

  /** `PATCH`: the summary by hand (owners and admins), or null to go back to the automatic one. */
  async update(actor: Actor, mountId: string, input: UpdateRepoMountDto): Promise<RepoMountDto> {
    const { mount } = await this.load(actor, mountId);
    await this.access.requireAdmin(actor, mount.workspaceId, "change a repo's summary");
    const summary = typeof input.summary === 'string' ? input.summary.replace(/\s+/g, ' ').trim() : null;
    if (summary) {
      await this.mounts.update({ id: mount.id }, { summary, summarySource: 'manual' });
    } else {
      await this.mounts.update({ id: mount.id }, { summarySource: null, summary: null });
      // Back to automatic: what GitHub says now, else what was kept.
      if ((await this.info.refresh(mount.id)) !== 'read') {
        await this.mounts.update({ id: mount.id }, this.info.automatic(mount.description, mount.readme?.lines.join('\n') ?? null));
      }
    }
    return this.get(actor, mountId);
  }

  /** `POST …/refresh`: reads the repo's info from GitHub again, for whoever can read its folder. */
  async refresh(actor: Actor, mountId: string): Promise<RepoMountDto> {
    await this.get(actor, mountId);
    const outcome = await this.info.refresh(mountId);
    if (outcome === 'not_connected') throw unavailable("GitHub isn't connected for this repo right now. An owner or admin installs the App again in Plugins.");
    if (outcome === 'failed') throw unavailable("GitHub can't be read right now, so the repo's info wasn't refreshed. What was kept stays.");
    return this.get(actor, mountId);
  }

  // --- changing --------------------------------------------------------------------------------

  /**
   * Mounts a repo at a path: inside a team folder, never inside or around another repo, never
   * over Otterflo's files. The folder is made in storage as the person (contracts/github.md).
   */
  async create(actor: Actor, workspaceId: string, input: CreateRepoMountDto): Promise<RepoMountDto> {
    await this.access.requireAdmin(actor, workspaceId, 'mount repos');
    const installation = await this.installations.requireConnected(workspaceId);
    let path;
    try {
      path = parseMountPath(input.path);
    } catch (error) {
      if (error instanceof MountPathError) throw invalid(error.message);
      throw error;
    }
    if (!isRepoName(input.repo)) throw invalid('Name the repo as owner/name, such as acme/app.');
    const viewer = await this.viewer(actor, workspaceId);
    const team = [...viewer.teams.values()].find((candidate) => candidate.name.toLowerCase() === path.teamName.toLowerCase());
    if (!team) throw invalid(`There is no team folder "${path.teamName}". A repo is mounted inside a team folder.`);
    const fullPath = `/${team.name}/${path.subpath}`;

    const existing = await this.forWorkspace(workspaceId);
    const sameRepo = existing.find((mount) => mount.repo.toLowerCase() === input.repo.toLowerCase());
    if (sameRepo) throw conflict(`${sameRepo.repo} is mounted already, at ${sameRepo.path}. A repo is mounted once per workspace.`);
    const nested = existing.find((mount) => mount.rootId === team.rootId && nests(mount.path, fullPath));
    if (nested) {
      throw conflict(
        isAtOrInside(fullPath, nested.path)
          ? `${fullPath} is inside the repo ${nested.repo} at ${nested.path}. A repo can't be mounted inside another.`
          : `${nested.path}, the repo ${nested.repo}, is inside ${fullPath}. A repo can't hold another.`,
      );
    }

    let repo;
    try {
      repo = await this.provider.repository(linkOf(installation), input.repo);
    } catch (error) {
      throw providerProblem(error, `The GitHub App can't see ${input.repo}. Add it to the App's repositories on GitHub.`);
    }

    const access = await this.storageAccess.issue(actor, workspaceId);
    const session = this.storage.withToken(access.token);
    const folder = await this.makeFolder(session, `/${team.name}`, path.subpath.split('/'));
    // From now on storage refuses writes inside it from every client (contracts/github.md, "Repo
    // mounts"), and is sure it is empty and not in or around another repo.
    await this.storageInternal.markRepoFolder(workspaceId, folder.id, repo.repo);

    let saved: RepoMount;
    try {
      saved = await this.mounts.save(
        this.mounts.create({
          workspaceId,
          teamId: team.id,
          subpath: path.subpath,
          repo: repo.repo,
          repoId: repo.id,
          defaultBranch: repo.defaultBranch,
          installationId: installation.installationId,
          private: repo.private,
          nodeId: folder.id,
          createdBy: actor.userId,
          // What GitHub said already; the README and the languages are read right after (contracts/github.md, "Repo info").
          description: repo.description?.trim() || null,
          languages: repo.language ? [repo.language] : [],
          ...this.info.automatic(repo.description ?? null, null),
        }),
      );
    } catch (error) {
      await this.storageInternal.unmarkRepoFolder(workspaceId, folder.id).catch(() => undefined);
      if (error instanceof QueryFailedError && (error.driverError as { code?: string } | undefined)?.code === '23505') {
        throw conflict(`${fullPath} or ${repo.repo} was mounted just now. Reload the repos.`);
      }
      throw error;
    }
    await this.takeBackSecrets(saved);
    await this.agentFiles.touch(workspaceId, { teams: [team.id] }, 'repo_mounted');
    this.info.refreshSoon(saved.id);
    const loaded = await this.mounts.findOneOrFail({ where: { id: saved.id }, relations: { creator: true } });
    return this.toDto(loaded, viewer.teams, installation)!;
  }

  /**
   * The mount's folder: free, or an empty folder. Missing folders are made, as the person; a
   * file, or a folder with anything in it, is refused (no mount over Otterflo's files).
   */
  private async makeFolder(session: StorageSession, teamPath: string, names: string[]): Promise<StorageNode> {
    const failed = (error: unknown): never => {
      if (error instanceof StorageError && error.status === 403) throw forbidden(`You can't write in ${teamPath}, so you can't mount a repo there.`);
      throw error;
    };
    const root: StorageNode | null = await session.resolve(teamPath).catch(failed);
    if (!root) throw invalid(`There is no team folder ${teamPath}.`);
    let parent: StorageNode = root;
    for (const [index, name] of names.entries()) {
      const path: string = `${parent.path}/${name}`;
      const last = index === names.length - 1;
      let node: StorageNode | null = await session.resolve(path).catch(failed);
      if (node?.kind === 'file') throw conflict(`${node.path} is a file. Pick an empty folder or a new path.`);
      if (node && last) {
        const inside = await session.list({ under: node.id, depth: 1, limit: 1 }).catch(failed);
        if (inside.nodes.length) throw conflict(`${node.path} already holds files. Pick an empty folder or a new path.`);
      }
      if (!node) {
        try {
          node = await session.createFolder(parent.id, name);
        } catch (error) {
          if (!(error instanceof StorageError && error.status === 409)) failed(error);
          node = await session.resolve(path).catch(failed);
          if (!node || node.kind !== 'folder') throw conflict(`${path} was taken just now. Pick another path.`);
        }
      }
      parent = node;
    }
    return parent;
  }

  /** A task's branches and pull requests, for whoever can see the task (TasksService.get checks). */
  async taskBranches(actor: Actor, taskId: string, workspaceId?: string): Promise<TaskBranchDto[]> {
    const task = await this.tasks.get(actor, taskId, workspaceId);
    if (!task.id) return [];
    const rows: Array<{
      mount_id: string;
      repo: string;
      subpath: string;
      team_name: string;
      branch: string;
      base_branch: string;
      pushed_sha: string | null;
      pushed_at: Date | null;
      pr_number: number | null;
      pr_url: string | null;
      pr_title: string | null;
      pr_state: PullRequestState | null;
      pr_draft: boolean;
      head_sha: string | null;
      merged_at: Date | null;
      watch: boolean;
      watch_stopped_reason: WatchStop | null;
      watch_wakes: number;
      watch_note: string | null;
    }> = await this.dataSource.query(
      `SELECT b."mount_id", m."repo", m."subpath", t."name" AS "team_name", b."branch", b."base_branch", b."pushed_sha", b."pushed_at",
              b."pr_number", b."pr_url", b."pr_title", b."pr_state", b."pr_draft", b."head_sha", b."merged_at",
              b."watch", b."watch_stopped_reason", b."watch_wakes", b."watch_note"
       FROM "github_task_branches" b JOIN "repo_mounts" m ON m."id" = b."mount_id" JOIN "teams" t ON t."id" = m."team_id"
       WHERE m."team_id" = $1 AND upper(b."task_id") = upper($2)
       ORDER BY m."repo"`,
      [task.teamId, task.id],
    );
    return rows.map((row) => ({
      mountId: row.mount_id,
      repo: row.repo,
      path: `/${row.team_name}/${row.subpath}`,
      branch: row.branch,
      baseBranch: row.base_branch,
      pushedSha: row.pushed_sha,
      pushedAt: row.pushed_at,
      pullRequest:
        row.pr_number !== null && row.pr_state
          ? { number: row.pr_number, url: row.pr_url ?? '', title: row.pr_title ?? '', state: row.pr_state, draft: row.pr_draft, headSha: row.head_sha, mergedAt: row.merged_at }
          : null,
      // contracts/github.md, "REST for repo work": each branch's watch.
      watch: watchView({ watch: row.watch, watchStoppedReason: row.watch_stopped_reason, watchWakes: row.watch_wakes, watchNote: row.watch_note }),
    }));
  }

  async remove(actor: Actor, mountId: string): Promise<void> {
    const { mount, viewer } = await this.load(actor, mountId);
    if (viewer.role === 'member') {
      if (!canRead(viewer, mount.teamId)) throw notFound('Repo not found.');
      throw forbidden('Only owners and admins can unmount repos.');
    }
    await this.unmount(actor, mount);
  }

  /** Unmounts every repo of a workspace, as disconnecting GitHub does. */
  async removeAll(actor: Actor, workspaceId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'unmount repos');
    for (const mount of await this.mounts.findBy({ workspaceId })) await this.unmount(actor, mount);
  }

  /**
   * The secrets set for this repo before it was unmounted work for it again (contracts/secrets.md, "Scope"):
   * the one saved last of each name. Only in the team folder it was in, so a secret never reaches the people
   * of another one by itself. The repo is mounted either way, so this never throws.
   */
  private async takeBackSecrets(mount: RepoMount): Promise<void> {
    try {
      await this.dataSource.query(
        `UPDATE "secrets" SET "mount_id" = $4, "subpath" = $5, "scope_key" = $6
          WHERE "id" IN (
            SELECT DISTINCT ON (s."name") s."id" FROM "secrets" s
             WHERE s."workspace_id" = $1 AND s."scope_kind" = 'repo' AND s."team_id" = $2 AND lower(s."repo") = lower($3)
               AND NOT EXISTS (SELECT 1 FROM "repo_mounts" m WHERE m."id" = s."mount_id")
             ORDER BY s."name", s."updated_at" DESC, s."id")`,
        [mount.workspaceId, mount.teamId, mount.repo, mount.id, mount.subpath, scopeKey({ kind: 'repo', mountId: mount.id })],
      );
    } catch (error) {
      this.logger.warn(`Workspace ${mount.workspaceId}: the secrets of a repo mounted again stay without it: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async unmount(actor: Actor, mount: RepoMount): Promise<void> {
    // Storage lets writes in again first: a mount whose folder stays marked would lock it for good.
    if (mount.nodeId) await this.storageInternal.unmarkRepoFolder(mount.workspaceId, mount.nodeId);
    await this.mounts.delete({ id: mount.id });
    if (mount.nodeId) await this.removeFolder(actor, mount.workspaceId, mount.nodeId);
    await this.agentFiles.touch(mount.workspaceId, { teams: [mount.teamId] }, 'repo_unmounted');
  }

  /**
   * The folder an unmounted repo had goes too, as the person: it was made for the repo, and git kept
   * it empty here. One that holds something by now stays, and so does one the person can't change.
   * The repo is unmounted either way, so this never throws.
   */
  private async removeFolder(actor: Actor, workspaceId: string, nodeId: string): Promise<void> {
    try {
      const session = this.storage.withToken((await this.storageAccess.issue(actor, workspaceId)).token);
      if (!(await session.list({ under: nodeId, depth: 1, limit: 1 })).nodes.length) await session.remove(nodeId);
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return;
      this.logger.warn(`Workspace ${workspaceId}: the folder of an unmounted repo stays: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * A mount's status and why (contracts/github.md, "Repo mounts"): connected while the workspace's
 * link is the mount's installation, isn't suspended, and the repo is still shared with the App.
 */
export function mountStatus(
  installation: Pick<GithubInstallation, 'installationId' | 'suspendedAt'> | null,
  mount: Pick<RepoMount, 'installationId' | 'removedFromAppAt'>,
): { status: MountStatus; statusReason: MountStatusReason | null } {
  if (!installation || installation.installationId !== mount.installationId) return { status: 'disconnected', statusReason: 'not_connected' };
  if (installation.suspendedAt) return { status: 'disconnected', statusReason: 'suspended' };
  if (mount.removedFromAppAt) return { status: 'disconnected', statusReason: 'removed_from_app' };
  return { status: 'connected', statusReason: null };
}
