import { forwardRef, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { aboutMount, type StoredAbout } from '../../chats/lib/message-about.js';
import { Run } from '../../runs/entities/run.entity.js';
import { RunContextParts } from '../../runs/services/run-context-parts.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { LeaseContext } from '../../runners/services/runners.service.js';
import type { HelperScope } from '../../swarms/lib/swarm-types.js';
import { HelperRepoResults, type HelperRepoResult } from '../../swarms/services/swarm-seams.js';
import { SwarmsService } from '../../swarms/services/swarms.service.js';
import type { PushApprovalDto, PushApprovalRequestDto, RemoteGitRunDto, RunGithubBranchDto, RunGithubBranchRequestDto, RunGithubPushDto, RunGitUpstreamDto } from '../dto/github.dto.js';
import { McpApprovalsService } from '../../mcp/services/mcp-approvals.service.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { type BranchConversation, CHAT_ID_CHARS, chatBranch, conversationBranchPrefix, isConversationBranch, taskBranch } from '../lib/branch-names.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../lib/github-provider.js';
import { gitProxyToken } from '../lib/github-tokens.js';
import { CHAT_REPOS, GITHUB_AGENT, type RunRepo } from '../lib/github-types.js';
import { type RepoSkip, repoSkipNotice, repoSkipNote } from '../lib/repo-skips.js';
import { pushScopeRefusal, repoWritePaths } from '../lib/helper-repos.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { providerProblem } from '../lib/provider-errors.js';
import { pickedMounts, type RepoPick } from '../lib/repo-picks.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { GithubWatchService } from './github-watch.service.js';
import { PullOpenerService } from './pull-opener.service.js';
import { RepoMirrorClient } from './repo-mirror.client.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { gitProxyUrl } from '../lib/git-proxy-url.js';
import { partsOf } from '../../pull-requests/lib/pull-parts.js';
import { pullSignals } from '../../pull-requests/lib/pull-signals.js';

/** The repos a run gets, and, for a chat, those it can read but didn't get. */
interface RunMounts {
  mounts: MountEntry[];
  others: MountEntry[];
  mac: boolean;
  /**
   * Repos it would have had but doesn't, and why (contracts/github.md, "When a run gets no repos"):
   * a server's setting or the workspace's link, never a person's choice. Null when nothing was left out.
   */
  skipped: LeftOut | null;
  /** The repos a chat is about, by mount id: what its person is told of `skipped`. Null for a task, whose folder's repos all count. */
  about: ReadonlySet<string> | null;
}

/** Repos a run doesn't get, and why. */
interface LeftOut {
  mounts: readonly MountEntry[];
  why: Omit<RepoSkip, 'repos' | 'roots'>;
}

/** The same by name, with the folders they are in. */
const skipOf = ({ mounts, why }: LeftOut): RepoSkip => ({
  ...why,
  repos: mounts.map((mount) => mount.repo),
  roots: [...new Set(mounts.map((mount) => mount.rootId))],
});

/** A run's notice about the repos it didn't get is sent once (`run.notice`), at its first context. */
const noticeKey = (runId: string) => `otterflo:github:repos-notice:${runId}`;

/**
 * A helper run's part in its lead's repo work (contracts/github.md, "Agents a run starts"): its
 * scope, and its lead's task when it combines on the lead's branch (`lead_branch`).
 */
interface HelperRepoWork {
  scope: HelperScope;
  leadTaskId: string | null;
}

/** The lead's branch in one repo: as its context names it, and whether it is on GitHub. */
interface LeadBranch {
  branch: string;
  pushed: boolean;
}

/** A push of a conversation's branch, as `pushed` recorded it: the git-changes module marks turns pushed by it. */
export interface BranchPush {
  run: Pick<Run, 'id' | 'workspaceId'>;
  row: GithubTaskBranch;
  repo: string;
  before: string;
  after: string;
  forced: boolean;
}

/**
 * What a run's repos gain in its context from the git-changes module (contracts/git-changes.md,
 * "Capturing a turn's changes", "Drop"): `changes: true` and the drops its session's checkout
 * applies first, by mount id.
 */
export type RepoExtras = (run: Run, repos: readonly RunRepo[]) => Promise<Map<string, Record<string, unknown>>>;

/**
 * GitHub in runs (contracts/github.md, "Runs" and "Repo work in every conversation"): a task's or
 * a chat's repos in its context, the upstream the runner's git proxy reaches for each, the
 * conversation's branch the run makes the first time it changes a repo, the pushes it (or a
 * person's Mac) reports, and the pull request that opens when a task run ends.
 */
@Injectable()
export class GithubRunsService implements OnModuleInit {
  private readonly logger = new Logger(GithubRunsService.name);
  private repoExtras: RepoExtras | null = null;
  private readonly pushListeners = new Set<(push: BranchPush) => Promise<void>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    private readonly contextParts: RunContextParts,
    private readonly runsService: RunsService,
    private readonly tasks: TasksService,
    private readonly mounts: RepoMountsService,
    private readonly installations: GithubInstallationsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
    private readonly mirror: RepoMirrorClient,
    @Inject(forwardRef(() => McpApprovalsService)) private readonly approvals: McpApprovalsService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly watch: GithubWatchService,
    private readonly swarms: SwarmsService,
    private readonly repoResults: HelperRepoResults,
    private readonly streams: RunStreamsService,
    private readonly redis: RedisService,
    private readonly pullOpener: PullOpenerService,
  ) {}

  onModuleInit(): void {
    this.contextParts.set('repos', (run, options) => this.reposFor(run, options));
    this.contextParts.addNotes((run, options) => this.notesFor(run, options));
    this.runsService.onRunEnded((event) => this.ended(event));
    // A helper's result lists its task's branches and pull requests (contracts/agent-swarms.md, "HelperResult").
    this.repoResults.set((runId) => this.helperRepos(runId));
    // The MCP guard points a chat run's agent to its checkouts: the repos this rule gives the run.
    this.mounts.useRunMounts(async (run) => (await this.mountsFor(run, { remote: !!run.runnerId }))?.mounts ?? []);
  }

  /** The git-changes module's fields on each repo of a run's context (it depends on this module, so it hands them over). */
  useRepoExtras(extras: RepoExtras): void {
    this.repoExtras = extras;
  }

  /** Called after each push of a conversation's branch is recorded: the git-changes module marks turns pushed. */
  onPushed(listener: (push: BranchPush) => Promise<void>): void {
    this.pushListeners.add(listener);
  }

  // --- the context -----------------------------------------------------------------------------

  /**
   * A task's or a chat's repos (contracts/github.md, "Runs" and "Chats"): a task run's are the
   * mounts at or inside its folder; a chat run's, the mounts its person can read, at most 8. Each
   * with the conversation's branch and the run's token for the git proxy. Reading the context makes
   * no branch: a repo where the conversation has none yet starts on its base branch
   * (`branchMade: false`), and `branch` is the name the runner (or the Mac app) gives it the first
   * time the agent changes the repo, then reports (`branchMade`). A run on its person's Mac gets
   * them with no proxy address or token: the app pushes with the person's own git ("On a Mac").
   * Every agent gets them, the built-in agent too, which works in a sandbox like a coding agent's
   * (contracts/builtin-agent.md). A server's run reaches the deployment's own git proxy at its
   * public address (contracts/run-locations.md, "Repos on a server"). Repos it would have had but
   * can't (a server's settings, the workspace's link, a repo taken from the App) are left out, and
   * the run says why (`run.notice`, "When a run gets no repos"), once.
   */
  async reposFor(run: Run, options: { remote: boolean }): Promise<RunRepo[]> {
    const target = await this.mountsFor(run, options);
    if (!target) return [];
    const proxy = target.mac ? null : options.remote ? this.env.GIT_PROXY_PUBLIC_URL : this.env.GIT_PROXY_URL;
    if (target.mounts.length && !target.mac && !proxy) {
      // A server's runner can't reach this server's git proxy: the run goes on without its repos, and says why.
      await this.tellSkipped(run, { mounts: target.mounts, why: { reason: 'git_proxy_no_public_address', runner: await this.runnerName(run) } }, target.about);
      return [];
    }
    if (target.skipped) await this.tellSkipped(run, target.skipped, target.about);
    if (!target.mounts.length) return [];
    const [title, person, made, helper] = await Promise.all([this.conversationTitle(run), this.personName(run.startedBy), this.conversationRows(run), this.helperWork(run)]);
    const named = this.branchName(run, title);
    // A helper that combines on its lead's branch starts from it once it is on GitHub (contracts/github.md, "Agents a run starts").
    const leads = helper?.leadTaskId ? await this.leadBranches(run.workspaceId, helper.leadTaskId, target.mounts) : null;
    const repos: RunRepo[] = target.mounts.map((mount) => {
      const row = made.get(mount.id);
      const lead = leads?.get(mount.id);
      const writePaths = helper ? repoWritePaths(helper.scope.write, mount.path) : null;
      return {
        mountId: mount.id,
        path: mount.path,
        repo: mount.repo,
        baseBranch: lead ? (lead.pushed ? lead.branch : mount.defaultBranch) : (row?.baseBranch ?? mount.defaultBranch),
        branch: row?.branch ?? named,
        branchMade: !!row,
        gitProxyUrl: proxy ? gitProxyUrl(proxy, run.id, mount.repo) : null,
        gitToken: proxy ? gitProxyToken(this.env.AGENTS_SERVICE_TOKEN!, run.id, mount.id) : null,
        author: { name: `${run.agent.name} for ${person}`, email: this.env.GIT_COMMIT_EMAIL },
        commitMessage: this.commitMessage(run, title),
        ...(writePaths ? { writePaths } : {}),
      };
    });
    // A run on a Mac sends no turn changes in v1 (contracts/git-changes.md, "Where nothing is captured").
    if (target.mac || !this.repoExtras) return repos;
    const extras = await this.repoExtras(run, repos).catch((error: unknown) => {
      this.logger.warn(`Run ${run.id}: its repos' changes and drops weren't added: ${error instanceof Error ? error.message : String(error)}`);
      return new Map<string, Record<string, unknown>>();
    });
    return repos.map((repo) => ({ ...repo, ...(extras.get(repo.mountId) ?? {}) }));
  }

  /**
   * Lines for the run's instruction: why repos it would have had aren't checked out ("When a run
   * gets no repos"), and a chat run's repos it didn't get, by path: "Ask for <path> to work in it."
   */
  async notesFor(run: Run, options: { remote: boolean }): Promise<string[]> {
    const target = await this.mountsFor(run, options).catch(() => null);
    if (!target) return [];
    const notes: string[] = [];
    const proxy = target.mac ? 'mac' : options.remote ? this.env.GIT_PROXY_PUBLIC_URL : this.env.GIT_PROXY_URL;
    const skipped: LeftOut | null =
      target.mounts.length && !proxy ? { mounts: target.mounts, why: { reason: 'git_proxy_no_public_address', runner: await this.runnerName(run) } } : target.skipped;
    if (skipped) notes.push(repoSkipNote(skipOf(skipped)));
    if (run.kind === 'chat' && target.others.length && proxy) {
      notes.push(
        [
          `More GitHub repos ${run.agent.name} can work in for this chat, not checked out in this run (a chat run gets ${CHAT_REPOS} at most). If the work needs one, tell the person what to ask for:`,
          ...target.others.map((mount) => `- ${mount.path} (${mount.repo}): "Ask for ${mount.path} to work in it."`),
        ].join('\n'),
      );
    }
    return notes;
  }

  /**
   * The run's notice about the repos it didn't get (`run.notice`, "When a run gets no repos"), sent
   * once per run. A chat's is only of the repos the chat is about (`about`): a chat could have every
   * repo its person can open, and one about something else would say it again with each answer. Its
   * agent knows of them all (`notesFor`). A chat run's keeps the folders they are in, never sent on:
   * the chat's readers who can't open them get it without the names (contracts/chat-sharing.md,
   * "Hidden parts"). Never throws.
   */
  private async tellSkipped(run: Run, left: LeftOut, about: ReadonlySet<string> | null): Promise<void> {
    const mounts = about ? left.mounts.filter((mount) => about.has(mount.id)) : left.mounts;
    if (!mounts.length) return;
    const skipped = skipOf({ ...left, mounts });
    try {
      const fresh = await this.redis.client.set(noticeKey(run.id), '1', 'EX', 7 * 24 * 3600, 'NX');
      if (!fresh) return;
      await this.streams.appendEvent(run.id, 'run.notice', { ...repoSkipNotice(skipped), ...(run.kind === 'chat' ? { roots: skipped.roots } : {}) });
    } catch (error) {
      this.logger.warn(`Run ${run.id}: its notice about repos wasn't sent: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * The mounts a run gets (and a chat run's others), or null for a run that never gets repos (not
   * a task's or a chat's, or a helper on a Mac). The one rule for its context, its git proxy's
   * upstream, the branches it makes and the pushes it reports. A run whose folder (a task's) or
   * person (a chat's) has repos that it can't get for a reason of the server's or the workspace's
   * gets them left out, with `skipped` saying why ("When a run gets no repos").
   */
  private async mountsFor(run: Run, options: { remote: boolean }): Promise<RunMounts | null> {
    if (run.kind === 'task' ? !run.taskId : run.kind !== 'chat' || !run.chatId) return null;
    const mac = options.remote && (await this.onMac(run));
    // A helper on its person's Mac gets no repos (contracts/agent-swarms.md, "Where helpers run"):
    // the Mac pushes with the person's own git, which nothing holds to the helper's scope. On a
    // server it gets them: its pushes go through the deployment's git proxy, which holds them
    // (contracts/github.md, "Agents a run starts").
    if (mac && run.swarmId) return null;
    // The repos it would have: a task's folder's, or a chat's person's.
    let wanted: MountEntry[];
    let about: ReadonlySet<string> | null = null;
    if (run.kind === 'task') {
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId!);
      if (!folder) return null;
      wanted = await this.mounts.inFolder(run.workspaceId, folder.rootId, folder.path);
    } else {
      ({ mounts: wanted, about } = await this.chatOrder(run, await this.readableMounts(run.workspaceId, run.startedBy)));
    }
    if (!wanted.length) return null;
    const none = (why: LeftOut['why']): RunMounts => ({ mounts: [], others: [], mac, skipped: { mounts: wanted, why }, about });
    if (!mac && !this.env.AGENTS_SERVICE_TOKEN) return none({ reason: 'no_service_token' });
    if (!(await this.provider.isConfigured())) return none({ reason: 'github_not_set_up' });
    const installation = await this.installations.forWorkspace(run.workspaceId);
    if (!installation) return none({ reason: 'github_not_connected' });
    if (installation.suspendedAt) return none({ reason: 'github_suspended', account: installation.accountLogin });
    const linked = wanted.filter((mount) => mount.installationId === installation.installationId);
    // Mounts of another installation (one from before the workspace installed the App again) count as not connected.
    if (!linked.length) return none({ reason: 'github_not_connected' });
    const usable = linked.filter((mount) => !mount.removedFromApp);
    const removed = linked.filter((mount) => mount.removedFromApp);
    const skipped: LeftOut | null = removed.length ? { mounts: removed, why: { reason: 'repos_removed', partial: usable.length > 0 } } : null;
    if (run.kind === 'task') return { mounts: usable, others: [], mac, skipped, about };
    return { mounts: usable.slice(0, CHAT_REPOS), others: usable.slice(CHAT_REPOS), mac, skipped, about };
  }

  /** Every mount whose folder the person can read, by path. */
  private async readableMounts(workspaceId: string, userId: string): Promise<MountEntry[]> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT t."id" FROM "workspace_members" m JOIN "teams" t ON t."workspace_id" = m."workspace_id"
       WHERE m."workspace_id" = $1 AND m."user_id" = $2
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, userId],
    );
    const teams = new Set(rows.map((row) => row.id));
    return (await this.mounts.forWorkspace(workspaceId)).filter((mount) => teams.has(mount.teamId));
  }

  /**
   * A chat run's mounts in the order it gets them (contracts/github.md, "Chats"): those the person
   * picked for the message, then those its instruction names (the person asked for them), then those
   * the chat has a branch in already (it worked in them), then those in the chat's folder (a
   * routine's team folder), then the rest, each by path. The first three kinds are the repos the
   * chat is about (`about`).
   */
  private async chatOrder(run: Run, mounts: MountEntry[]): Promise<{ mounts: MountEntry[]; about: Set<string> }> {
    const branched: Array<{ mount_id: string }> = await this.dataSource.query(`SELECT "mount_id" FROM "github_task_branches" WHERE "chat_id" = $1`, [run.chatId]);
    const has = new Set(branched.map((row) => row.mount_id));
    const routineTeam: Array<{ team_id: string }> = run.routineId ? await this.dataSource.query(`SELECT "team_id" FROM "routines" WHERE "id" = $1`, [run.routineId]) : [];
    const team = routineTeam[0]?.team_id ?? null;
    const asked = run.instruction.toLowerCase();
    const picked = pickedMounts(mounts, await this.picksOf(run));
    const rank = (mount: MountEntry) =>
      picked.has(mount.id) ? 0 : asked.includes(mount.path.toLowerCase()) || asked.includes(mount.repo.toLowerCase()) ? 1 : has.has(mount.id) ? 2 : mount.teamId === team ? 3 : 4;
    return {
      mounts: [...mounts].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path)),
      about: new Set(mounts.filter((mount) => rank(mount) < 3).map((mount) => mount.id)),
    };
  }

  /**
   * What the messages that started a chat's run point at. Settled when it starts: its checkouts are
   * made then, so a message sent to it while it works picks nothing. A run a move carried on has the
   * first run's message; the rest of what that one started with is found by it.
   */
  private async picksOf(run: Run): Promise<RepoPick[]> {
    const rows: Array<{ attachments: Array<{ nodeId: string }> | null; about: StoredAbout | null }> = await this.dataSource.query(
      `SELECT "attachments", "about" FROM "chat_messages"
       WHERE "id" = $1 OR "started_run_id" = $2 OR "started_run_id" = (SELECT "started_run_id" FROM "chat_messages" WHERE "id" = $1)`,
      [run.messageId, run.id],
    );
    return rows.map((row) => ({ nodeIds: (row.attachments ?? []).map((attachment) => attachment.nodeId), mountId: aboutMount(row.about) }));
  }

  /** Whether a remote run went to its person's own Mac. */
  private async onMac(run: Run): Promise<boolean> {
    const rows: Array<{ kind: string | null; personal_user_id: string | null }> = run.runnerId
      ? await this.dataSource.query(`SELECT "kind", "personal_user_id" FROM "runners" WHERE "id" = $1`, [run.runnerId])
      : [];
    const row = rows[0];
    return !row || (row.kind ?? (row.personal_user_id ? 'mac' : 'workspace')) === 'mac';
  }

  private async runnerName(run: Run): Promise<string | null> {
    if (!run.runnerId) return null;
    const rows: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "runners" WHERE "id" = $1`, [run.runnerId]);
    return rows[0]?.name ?? null;
  }

  /**
   * For the deployment's git proxy (`GET /internal/runs/:runId/github/remote`, contracts/run-locations.md,
   * "Repos on a server"): a server's run, while it goes and a lease of the runner it went to holds it,
   * with what the proxy needs to take its tokens: the repos (each `gitToken`), its rules for
   * `git_push`, who it works for, and a helper's scope. `404` for any other run; `409` once it ended.
   * A helper's repos go only to a proxy that holds its pushes to its scope (`scopes`, `?scopes=1`):
   * one from before never takes a helper's tokens (contracts/github.md, "Agents a run starts").
   */
  async remoteRun(runId: string, options: { scopes: boolean }): Promise<RemoteGitRunDto> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run || !run.runnerId) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more GitHub access.');
    const leased: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "runner_leases" l JOIN "runners" n ON n."id" = l."runner_id" WHERE l."run_id" = $1 AND l."runner_id" = $2 AND n."revoked_at" IS NULL`,
      [run.id, run.runnerId],
    );
    if (!leased.length || (await this.onMac(run))) throw notFound('Run not found.');
    const [repos, rules, person, helper] = await Promise.all([
      this.reposFor(run, { remote: true }),
      this.runsService.rulesFor(run),
      this.personName(run.startedBy),
      this.helperWork(run),
    ]);
    return {
      runId: run.id,
      runnerId: run.runnerId,
      workspaceId: run.workspaceId,
      agent: { id: run.agent.id, name: run.agent.name },
      person: { userId: run.startedBy, name: person },
      // No rule: the runner's default, Allowed (contracts/github.md, "The push rule").
      gitPush: rules.git_push ?? rules['*'] ?? null,
      // A push that rewrites the branch follows the stricter of the two; no rule: Ask.
      gitForcePush: rules.git_force_push ?? rules['*'] ?? null,
      helperScope: helper ? { write: [...helper.scope.write], shared: [...helper.scope.shared] } : null,
      // A helper's repos only with its scope, to a proxy that holds it: never without either.
      repos: run.swarmId && (!options.scopes || !helper) ? [] : repos,
    };
  }

  /**
   * A push of a server's run (`POST /internal/runs/:runId/github/push-approval`): the deployment's
   * git proxy holds it, and the API makes the same `git_push` card a run's push gets, held as the
   * MCP server holds a call (McpApprovalsService), so the run's starter answers it in their Inbox.
   */
  async pushApproval(runId: string, input: PushApprovalRequestDto, signal: AbortSignal): Promise<PushApprovalDto> {
    // The run's repos as the proxy took them: a helper's, with the `writePaths` checked below.
    const remote = await this.remoteRun(runId, { scopes: true });
    const run = (await this.runs.findOneBy({ id: remote.runId }))!;
    // A run someone stopped pushes what it left at its end, but nobody is asked any more: a card
    // would wait for nobody (contracts/github.md, "Checkouts"). Refused at once, as Otterflo's own.
    if (run.status === 'stopped') return { decision: 'deny', message: 'the run stopped before anyone answered', expired: false, refused: 'stopped' };
    // A helper's push outside its repo scope never reaches its person (contracts/github.md, "Agents a run starts"):
    // checked against the files the proxy saw in the push's own commits, and refused without them.
    // An automatic refusal, not a person's answer: `refused` tells the proxy to word it so.
    const outside = this.outsideScope(remote.repos as RunRepo[], input);
    if (outside) return { decision: 'deny', message: outside, expired: false, refused: 'scope' };
    await this.madeByPush(run, remote.repos as RunRepo[], input.input);
    const held = await this.approvals.hold({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
      tool: 'git_push',
      args: input.input,
      signal,
      card: { title: input.title, details: input.details },
    });
    if (!held) {
      const rows: Array<{ decision: string | null }> = await this.dataSource.query(
        `SELECT "decision" FROM "approvals" WHERE "run_id" = $1 AND "tool" = 'git_push' AND "status" = 'allowed' ORDER BY "decided_at" DESC NULLS LAST LIMIT 1`,
        [run.id],
      );
      return { decision: rows[0]?.decision === 'always_allow' ? 'always_allow' : 'allow_once', message: null, expired: false };
    }
    const refusal = (held._meta as { otterflo?: { approval?: string } } | undefined)?.otterflo?.approval;
    const rows: Array<{ message: string | null }> =
      refusal === 'denied'
        ? await this.dataSource.query(
            `SELECT "message" FROM "approvals" WHERE "run_id" = $1 AND "tool" = 'git_push' AND "status" = 'denied' ORDER BY "decided_at" DESC NULLS LAST LIMIT 1`,
            [run.id],
          )
        : [];
    return { decision: 'deny', message: rows[0]?.message ?? null, expired: refusal === 'expired' };
  }

  /**
   * Why a helper's push is refused at once: its own commits change files outside its scope in that
   * repo, by the list the proxy checked and sent (`pushedFiles`), never the card's diff. Null for any
   * other push. A repo is mounted once per workspace, so its name finds it.
   */
  private outsideScope(repos: readonly RunRepo[], request: PushApprovalRequestDto): string | null {
    const name = typeof request.input.repo === 'string' ? request.input.repo.toLowerCase() : '';
    const repo = repos.find((each) => each.repo.toLowerCase() === name);
    return repo ? pushScopeRefusal(repo, { files: request.pushedFiles ?? null, count: request.pushedFileCount ?? null }) : null;
  }

  /**
   * A push that asks, from a runner that never said it made the branch: the push makes it the
   * conversation's first. The card names the repo, not the mount: two folders of one repo leave it
   * to the push's report.
   */
  private async madeByPush(run: Run, repos: RunRepo[], push: Record<string, unknown>): Promise<void> {
    const repo = typeof push.repo === 'string' ? push.repo.toLowerCase() : '';
    const branch = typeof push.branch === 'string' ? push.branch : '';
    const matching = repos.filter((each) => each.repo.toLowerCase() === repo);
    if (!branch || matching.length !== 1 || matching[0]!.branchMade) return;
    const { row, made } = await this.makeBranch(run, await this.runMount(run, matching[0]!.mountId), branch);
    if (made) await this.conversationBranches.updated(row);
  }

  // --- the conversation's branches -------------------------------------------------------------

  /** The task's or the chat's branch, as the run's context names it before it is made. */
  private branchName(run: Run, title: string): string {
    return run.kind === 'chat' ? chatBranch(run.chatId!, title) : taskBranch(run.taskId!, title);
  }

  private conversationOf(run: Run): BranchConversation {
    return run.kind === 'chat' ? { chatId: run.chatId! } : { taskId: run.taskId! };
  }

  /** The conversation's branches, by mount. */
  private async conversationRows(run: Run): Promise<Map<string, GithubTaskBranch>> {
    const rows = await this.branches.find({ where: run.kind === 'chat' ? { chatId: run.chatId! } : { workspaceId: run.workspaceId, taskId: run.taskId! } });
    return new Map(rows.map((row) => [row.mountId, row]));
  }

  /** The conversation's branch in one repo, once a run of it made it. */
  private conversationRow(run: Run, mountId: string): Promise<GithubTaskBranch | null> {
    return this.branches.findOneBy(run.kind === 'chat' ? { mountId, chatId: run.chatId! } : { mountId, taskId: run.taskId! });
  }

  /**
   * The conversation's branch in one of the run's repos, kept from the first time a run says it
   * made it (contracts/github.md, "Runs"): with a row, `branch` must be its name; without one, one
   * of the conversation's (`otterflo/<TASK-ID>…`, `otterflo/chat-<8 characters>…`). Said again, the
   * same row; this run becomes its newest. `made`: the row is new.
   */
  private async makeBranch(run: Run, mount: MountEntry, branch: string): Promise<{ row: GithubTaskBranch; made: boolean }> {
    let row = await this.conversationRow(run, mount.id);
    if (!row) {
      const conversation = this.conversationOf(run);
      if (!isConversationBranch(branch, conversation)) {
        throw invalid(`${branch} isn't this ${run.kind}'s branch: its branches start with ${conversationBranchPrefix(conversation)}.`);
      }
      const chat = run.kind === 'chat';
      // A helper that combines on its lead's branch records it as its base: where its work goes.
      const helper = chat ? null : await this.helperWork(run);
      const base = helper?.leadTaskId ? ((await this.leadBranches(run.workspaceId, helper.leadTaskId, [mount])).get(mount.id)?.branch ?? mount.defaultBranch) : mount.defaultBranch;
      const inserted: unknown[] = await this.dataSource.query(
        `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "${chat ? 'chat_id' : 'task_id'}", "branch", "base_branch", "started_by", "last_run_id")
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING
         RETURNING "id"`,
        [run.workspaceId, mount.id, chat ? run.chatId : run.taskId, branch, base, run.startedBy, run.id],
      );
      row = await this.conversationRow(run, mount.id);
      // The name is taken in that repo by another conversation's branch.
      if (!row) throw conflict(`${branch} is another conversation's branch in ${mount.repo}.`);
      if (inserted.length) return { row, made: true };
    }
    if (row.branch !== branch) throw invalid(`This ${run.kind}'s branch in ${mount.repo} is ${row.branch}, not ${branch}.`);
    if (row.lastRunId !== run.id) {
      await this.branches.update({ id: row.id }, { lastRunId: run.id });
      row.lastRunId = run.id;
    }
    return { row, made: false };
  }

  /** The task's title, or the chat's (null while it has none). */
  private async conversationTitle(run: Run): Promise<string> {
    if (run.kind === 'chat') {
      const rows: Array<{ title: string | null }> = await this.dataSource.query(`SELECT "title" FROM "chats" WHERE "id" = $1`, [run.chatId]);
      return rows[0]?.title?.trim() ?? '';
    }
    return this.taskTitle(run.workspaceId, run.taskId!);
  }

  /**
   * For the commit the runner makes of uncommitted work at the end: `<TASK-ID> <task title>`. A
   * chat's title is its own people's, and whoever reads the repo isn't, so its commits go by the id
   * its branch has.
   */
  private commitMessage(run: Run, title: string): string {
    if (run.kind === 'chat') return `Otterflo chat ${run.chatId!.slice(0, CHAT_ID_CHARS)}`;
    return `${run.taskId} ${title}`.trim();
  }

  private async taskTitle(workspaceId: string, taskId: string): Promise<string> {
    const rows: Array<{ title: string }> = await this.dataSource.query(
      `SELECT "title" FROM "task_index" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) ORDER BY "created_at" ASC NULLS LAST LIMIT 1`,
      [workspaceId, taskId],
    );
    return rows[0]?.title ?? '';
  }

  private async personName(userId: string): Promise<string> {
    const rows: Array<{ name: string | null; email: string }> = await this.dataSource.query(`SELECT "name", "email" FROM "users" WHERE "id" = $1`, [userId]);
    return rows[0]?.name?.trim() || rows[0]?.email || 'Former member';
  }

  // --- the runner's routes ---------------------------------------------------------------------

  /** A task's or a chat's run, while it goes. */
  private async liveRun(runId: string): Promise<Run> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more GitHub access.');
    if (run.kind === 'task' ? !run.taskId : run.kind !== 'chat' || !run.chatId) throw invalid('Only task and chat runs work on repos.');
    return run;
  }

  /**
   * One of the repos a run gets, by the rule its context follows (never the caller's word), while
   * its person still reaches the repo's folder. The conversation needn't have its branch there yet.
   */
  private async runMount(run: Run, mountId: string): Promise<MountEntry> {
    const target = isUuid(mountId) ? await this.mountsFor(run, { remote: !!run.runnerId }) : null;
    const mount = target?.mounts.find((entry) => entry.id === mountId);
    if (mount) {
      if (!(await this.reaches(run.workspaceId, run.startedBy, mount.teamId))) throw forbidden("The person this run works for can no longer open the repo's folder.");
      return mount;
    }
    // A chat run gets only the repos its person can open: one they no longer can says so.
    const other = run.kind === 'chat' && isUuid(mountId) ? (await this.mounts.forWorkspace(run.workspaceId)).find((entry) => entry.id === mountId) : undefined;
    if (other && !(await this.reaches(run.workspaceId, run.startedBy, other.teamId))) throw forbidden("The person this run works for can no longer open the repo's folder.");
    throw notFound("This run's conversation holds no such repo.");
  }

  /** A run's repo, while the run goes, with the conversation's branch there once it is made. */
  private async runRepo(runId: string, mountId: string): Promise<{ run: Run; mount: MountEntry; branch: GithubTaskBranch | null }> {
    const run = await this.liveRun(runId);
    const mount = await this.runMount(run, mountId);
    return { run, mount, branch: await this.conversationRow(run, mount.id) };
  }

  /** Whether a person may still use a mount: a member who reads its team folder. */
  async reaches(workspaceId: string, userId: string, teamId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "workspace_members" m JOIN "teams" t ON t."id" = $3 AND t."workspace_id" = m."workspace_id"
       WHERE m."workspace_id" = $1 AND m."user_id" = $2
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, userId, teamId],
    );
    return rows.length > 0;
  }

  /**
   * Where the runner's git proxy fetches from and pushes to for one repo, and the header it adds
   * (contracts/github.md, "Providers", (a)). Never a token the sandbox sees.
   */
  async upstream(runId: string, mountId: string): Promise<RunGitUpstreamDto> {
    const run = await this.liveRun(runId);
    const installation = await this.installations.requireConnected(run.workspaceId);
    // Only the run's repos, linked through this installation: the fetch at its start comes before any branch is made.
    const mount = await this.runMount(run, mountId);
    // The conversation's branch in the repo, made or still to make: through Otterflo Cloud, a write token pushes only it.
    const made = await this.conversationRow(run, mount.id);
    const branch = made?.branch ?? this.branchName(run, await this.conversationTitle(run));
    try {
      const upstream = await this.provider.gitUpstream(linkOf(installation), mount.repo, 'write', { userId: run.startedBy }, { runId: run.id, branch });
      return { repo: mount.repo, upstreamUrl: upstream.url, authorization: upstream.authorization, expiresAt: upstream.expiresAt };
    } catch (error) {
      throw providerProblem(error, `GitHub refused access to ${mount.repo}. Check that the App can still see it.`);
    }
  }

  /**
   * The run made its conversation's branch in one of its repos, the first time the agent changed
   * it (`POST /internal/runs/:runId/github/branches`, and the lease's twin): the API keeps it from
   * now on, and the conversation lists it. Said again, the same answer.
   */
  async branchMade(runId: string, input: RunGithubBranchRequestDto): Promise<RunGithubBranchDto> {
    const run = await this.liveRun(runId);
    const mount = await this.runMount(run, input.mountId);
    const { row, made } = await this.makeBranch(run, mount, input.branch);
    if (made) await this.conversationBranches.updated(row);
    return { mountId: mount.id, branch: row.branch, baseBranch: row.baseBranch };
  }

  /** The lease's twin of the internal branches route, for a person's Mac and a server's runner: its run only. */
  async branchMadeByLease(lease: LeaseContext, input: RunGithubBranchRequestDto): Promise<RunGithubBranchDto> {
    if (lease.ended) throw conflict('This run has ended, so it gets no more GitHub access.');
    return this.branchMade(lease.runId, input);
  }

  /**
   * The runner's proxy pushed the run's branch, or, from a person's Mac, the app did
   * (`POST /v1/runner/runs/:runId/github/pushes`): the branch's `pushedSha` and `pushedAt`. A push
   * of a branch nobody said was made makes it first, as `branchMade` would. New commits count as
   * progress for its watch.
   */
  async pushed(runId: string, input: RunGithubPushDto): Promise<void> {
    const { run, mount, branch } = await this.runRepo(runId, input.mountId);
    const row = branch ?? (await this.makeBranch(run, mount, input.branch)).row;
    if (row.branch !== input.branch) return;
    await this.recordPush(run, row, mount.repo, input, { lastRun: true });
  }

  /**
   * A push Otterflo made itself, after the run's end: Undo this turn's revert, from a server
   * runner's mirror (contracts/git-changes.md, "Revert (pushed)"). Recorded as any push of the
   * branch, without making the run its latest.
   */
  async pushedForUndo(run: Pick<Run, 'id' | 'workspaceId'>, row: GithubTaskBranch, repo: string, push: { before: string; after: string }): Promise<void> {
    await this.recordPush(run, row, repo, { ...push, forced: false }, { lastRun: false });
  }

  private async recordPush(
    run: Pick<Run, 'id' | 'workspaceId'>,
    row: GithubTaskBranch,
    repo: string,
    push: { before: string; after: string; forced: boolean },
    options: { lastRun: boolean },
  ): Promise<void> {
    await this.branches.update({ id: row.id }, { pushedSha: push.after, pushedAt: new Date(), headSha: push.after, ...(options.lastRun ? { lastRunId: run.id } : {}) });
    if (push.after !== row.pushedSha) await this.watch.progress(row.id);
    // Other runners' mirrors fetch the push at their next read.
    await this.mirror.stale(run.workspaceId, repo);
    // Whether its pull request merges isn't known from here on: GitHub's webhook comes a moment later, or not at all.
    if (row.prNumber !== null && row.prState === 'open') await pullSignals.raise({ workspaceId: run.workspaceId, mountId: row.mountId, repo, number: row.prNumber, parts: partsOf('push', null) });
    await this.conversationBranches.updated(row);
    const pushed = { ...row, pushedSha: push.after, headSha: push.after };
    for (const listener of this.pushListeners) {
      await listener({ run, row: pushed, repo, before: push.before, after: push.after, forced: push.forced }).catch((error: unknown) => {
        this.logger.warn(`The push of ${row.branch} in ${repo}: a listener failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }

  /** The Mac's twin of the internal pushes route: its run's lease, for that run only. */
  async pushedFromMac(lease: LeaseContext, input: RunGithubPushDto): Promise<void> {
    if (!lease.mac) throw forbidden("Only a run on a person's Mac reports its pushes here: a server's runner reports them through the git proxy.");
    if (lease.ended) throw conflict('This run has ended, so it gets no more GitHub access.');
    await this.pushed(lease.runId, input);
  }

  // --- run end ---------------------------------------------------------------------------------

  /**
   * When a task run ends, each branch it worked on that is on GitHub and has no open pull request
   * gets one, opened through the provider as the run's person (contracts/github.md, "Branches and
   * pull requests"), and watched from then on. A draft when the run failed or was stopped. Tried
   * again until it succeeds. A chat run opens nothing: its pull request opens when someone asks.
   */
  async ended(event: RunEndedEvent): Promise<void> {
    if (event.kind !== 'task' || !event.taskId || !(await this.provider.isConfigured())) return;
    // A helper that combines on its lead's branch opens none: its lead merges its branch and opens
    // one pull request (contracts/github.md, "Agents a run starts").
    const run = await this.runs.findOneBy({ id: event.runId });
    if (run && (await this.helperWork(run))?.leadTaskId) return;
    await this.pullOpener.openAtRunEnd(event);
  }

  // --- the agents a run starts -----------------------------------------------------------------

  /** A helper run's scope, and its lead's task when it combines on the lead's branch; null for any other run. */
  private async helperWork(run: Run): Promise<HelperRepoWork | null> {
    if (!run.swarmId) return null;
    const helper = await this.swarms.helperOf(run.id);
    if (!helper) return null;
    const leadTaskId = helper.combine === 'lead_branch' && helper.lead.kind === 'task' ? helper.lead.taskId : null;
    return { scope: helper.scope, leadTaskId };
  }

  /**
   * The lead task's branch in each repo: its name once a run of it made it, else the name its
   * context gives it, and whether it is on GitHub (pushed, or seen there by a webhook).
   */
  private async leadBranches(workspaceId: string, leadTaskId: string, mounts: readonly MountEntry[]): Promise<Map<string, LeadBranch>> {
    const rows = mounts.length ? await this.branches.find({ where: { workspaceId, taskId: leadTaskId, mountId: In(mounts.map((mount) => mount.id)) } }) : [];
    const named = rows.length === mounts.length ? '' : taskBranch(leadTaskId, await this.taskTitle(workspaceId, leadTaskId));
    return new Map(
      mounts.map((mount) => {
        const row = rows.find((candidate) => candidate.mountId === mount.id);
        return [mount.id, row ? { branch: row.branch, pushed: !!(row.pushedSha ?? row.headSha) } : { branch: named, pushed: false }];
      }),
    );
  }

  /**
   * A merged pull request of a task's branch moves the tasks of the agents its runs combined on it
   * in that repo from In review to Done, as GitHub for the person their branches were started for
   * (contracts/github.md, "Agents a run starts"). Others stay as they are.
   */
  async combinedMerged(mount: MountEntry, merged: GithubTaskBranch): Promise<void> {
    if (!merged.taskId) return;
    const helpers = await this.swarms.combinedOnTask(mount.workspaceId, merged.taskId);
    if (!helpers.length) return;
    const rows = await this.branches.find({ where: { workspaceId: mount.workspaceId, mountId: mount.id, taskId: In(helpers.map((helper) => helper.taskId)) } });
    for (const row of rows) {
      const userId = row.startedBy ?? merged.startedBy;
      if (!row.taskId || !userId) continue;
      try {
        await this.tasks.setStatusAs({ workspaceId: mount.workspaceId, taskId: row.taskId, userId, status: 'done', agent: { ...GITHUB_AGENT }, onlyFrom: ['in_review'] });
      } catch (error) {
        // Storage being down passes: GitHub delivers again. A person who left, or a broken file, won't.
        if (error instanceof AppError && error.code !== 'storage_unavailable') {
          this.logger.warn(`${row.taskId} could not move to Done after ${mount.repo}#${merged.prNumber} was merged: ${error.message}`);
          continue;
        }
        throw error;
      }
    }
  }

  /**
   * A helper run's branches and pull requests, for its result (contracts/agent-swarms.md,
   * "HelperResult"): its task's, in every repo. A helper whose end opens pull requests has them
   * opened first, so its lead reads them whichever run-ended listener comes first.
   */
  async helperRepos(runId: string): Promise<HelperRepoResult> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run || run.kind !== 'task' || !run.taskId) return { branches: [], pullRequests: [] };
    if (run.finishedAt && !(await this.helperWork(run))?.leadTaskId && (await this.provider.isConfigured())) {
      await this.pullOpener.openAtRunEnd({
        runId: run.id,
        workspaceId: run.workspaceId,
        kind: run.kind,
        taskId: run.taskId,
        status: run.status,
        summary: run.summary,
        changedFiles: run.changedFiles ?? [],
        startedBy: { userId: run.startedBy, name: await this.personName(run.startedBy) },
      });
    }
    const [rows, mounts] = await Promise.all([this.branches.find({ where: { workspaceId: run.workspaceId, taskId: run.taskId } }), this.mounts.forWorkspace(run.workspaceId)]);
    const result: HelperRepoResult = { branches: [], pullRequests: [] };
    for (const row of rows) {
      const mount = mounts.find((entry) => entry.id === row.mountId);
      if (!mount) continue;
      result.branches.push({ repo: mount.repo, path: mount.path, branch: row.branch, headSha: row.pushedSha ?? row.headSha ?? null, pushed: !!row.pushedSha });
      if (row.prNumber && row.prUrl && row.prState) {
        result.pullRequests.push({ repo: mount.repo, number: row.prNumber, url: row.prUrl, state: row.prState, draft: row.prDraft });
      }
    }
    return result;
  }
}
