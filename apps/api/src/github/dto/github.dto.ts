import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { type ActsAs, GITHUB_PROVIDERS, type GithubProviderId } from '../lib/github-provider.js';
import { MOUNT_STATUS_REASONS, MOUNT_STATUSES, type MountStatus, type MountStatusReason, PR_STATES, PUSHED_FILES, type PullRequestState, WATCH_STOPS, type WatchStop } from '../lib/github-types.js';
import { CheckDto } from './repo-reads.dto.js';

// --- requests -----------------------------------------------------------------------------------

/** `PATCH /v1/plugins/repos/:mountId`: the summary by hand, or null to go back to the automatic one. */
export class UpdateRepoMountDto {
  @ApiProperty({ type: String, nullable: true, maxLength: 280, description: 'Set by hand (`summarySource: "manual"`), or null for the automatic summary.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(280)
  summary: string | null;
}

export class CreateRepoMountDto {
  @ApiProperty({ example: 'acme/app', description: '`owner/name` of a repo the GitHub App can see.' })
  @Trim()
  @IsString()
  @Length(3, 140)
  repo: string;

  @ApiProperty({ example: '/Engineering/Projects/acme/app', description: 'The workspace path: a team folder, then at least one folder name.' })
  @Trim()
  @IsString()
  @Length(2, 4096)
  path: string;
}

/** `POST /v1/chats/:chatId/pull-requests` (contracts/github.md, "REST for repo work"). */
export class OpenChatPullRequestDto {
  @ApiProperty({ format: 'uuid', description: "The repo mount whose chat branch it opens from." })
  @IsUUID('all')
  mountId: string;

  @ApiProperty({ required: false, maxLength: 250, description: "Default: AI's, else its newest commit. Never the chat's title: whoever reads GitHub isn't whoever reads the chat." })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 250)
  title?: string;

  @ApiProperty({ required: false, maxLength: 60000, description: "Markdown. Default: AI's, else the latest run's summary, with a link to the chat." })
  @IsOptional()
  @IsString()
  @MaxLength(60_000)
  body?: string;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  draft?: boolean;
}

/** `PUT /v1/chats/:chatId/branches/:mountId/watch` and the task's twin. */
export class SetWatchDto {
  @ApiProperty({ description: 'Watch the pull request, or stop.' })
  @IsBoolean()
  on: boolean;
}

export class RunGitUpstreamRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all')
  mountId: string;
}

/** `POST …/runs/:runId/github/branches`: the run made its conversation's branch in one of its repos. */
export class RunGithubBranchRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all')
  mountId: string;

  @ApiProperty({ example: 'otterflo/chat-4f0e2a77-tidy-the-styles', description: "The context's `branch` for the repo." })
  @IsString()
  @Length(1, 255)
  branch: string;
}

export class RunGithubPushDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all')
  mountId: string;

  @ApiProperty({ example: 'otterflo/DEV-12-fix-the-login-page' })
  @IsString()
  @Length(1, 255)
  branch: string;

  @ApiProperty({ description: 'What the branch was on GitHub before: 40 zeros when it was new.' })
  @Matches(/^[0-9a-f]{40}$/)
  before: string;

  @ApiProperty()
  @Matches(/^[0-9a-f]{40}$/)
  after: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  commits: number;

  @ApiProperty()
  @IsBoolean()
  forced: boolean;
}

// --- responses ----------------------------------------------------------------------------------

class PersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class GithubAccountDto {
  @ApiProperty({ example: 'acme' })
  login: string;

  @ApiProperty({ example: 'Organization' })
  type: string;
}

export class GithubInstallationDto {
  @ApiProperty({ example: '12345678', description: "GitHub's id of the installation." })
  id: string;

  @ApiProperty({ type: GithubAccountDto })
  account: GithubAccountDto;

  @ApiProperty({ example: 'selected' })
  repositorySelection: string;

  @ApiProperty()
  suspended: boolean;

  @ApiProperty({ type: PersonDto, nullable: true })
  installedBy: PersonDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class GithubStatusDto {
  @ApiProperty({ description: 'GitHub is set up on this server.' })
  configured: boolean;

  @ApiProperty({ enum: GITHUB_PROVIDERS, description: 'What talks to GitHub for this server (contracts/github.md, "Providers").' })
  provider: GithubProviderId;

  @ApiProperty({ enum: ['app', 'person'], description: "Who pushes and pull requests show as on GitHub: the App's bot, or the person who connected." })
  actsAs: ActsAs;

  @ApiProperty({ type: GithubInstallationDto, nullable: true })
  installation: GithubInstallationDto | null;

  @ApiProperty({
    enum: ['github_not_set_up', 'service_off', 'plan_limit', 'cloud_unreachable'],
    nullable: true,
    description:
      'Why GitHub is off or limited here, or null: no App of this server\'s and no Otterflo Cloud link with `github` (`github_not_set_up`), linked with `github` off (`service_off`), the plan\'s GitHub calls used up (`plan_limit`: git still works), Otterflo Cloud out of reach (`cloud_unreachable`). Words of contracts/plugins.md, "The catalog".',
  })
  reason: 'github_not_set_up' | 'service_off' | 'plan_limit' | 'cloud_unreachable' | null;
}

export class InstallLinkDto {
  @ApiProperty({ example: 'https://github.com/apps/otterflo/installations/new?state=…' })
  url: string;
}

export class GithubRepositoryDto {
  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty()
  private: boolean;

  @ApiProperty({ example: 'main' })
  defaultBranch: string;

  @ApiProperty({ description: 'Mounted in this workspace already.' })
  mounted: boolean;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'TypeScript', description: "GitHub's main language for it." })
  language: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Its last push.' })
  pushedAt: string | null;
}

export class RepoMountDto {
  @ApiProperty({ enum: ['repo'], description: 'What the tree shows it as.' })
  kind: 'repo';

  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ format: 'uuid' })
  teamId: string;

  @ApiProperty({ example: '/Engineering/Projects/acme/app' })
  path: string;

  @ApiProperty({ example: 'projects/acme/app' })
  subpath: string;

  @ApiProperty({ example: 'app' })
  name: string;

  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty({ example: 'main' })
  defaultBranch: string;

  @ApiProperty({ example: '12345678' })
  installationId: string;

  @ApiProperty()
  private: boolean;

  @ApiProperty({ enum: MOUNT_STATUSES })
  status: MountStatus;

  @ApiProperty({
    enum: MOUNT_STATUS_REASONS,
    nullable: true,
    description:
      'Why it is disconnected: `not_connected` (the workspace has no link, or another), `suspended` (the App is suspended on GitHub) or `removed_from_app` (the repo was taken from the App\'s repositories on GitHub). Null while connected.',
  })
  statusReason: MountStatusReason | null;

  @ApiProperty({ type: PersonDto, nullable: true })
  createdBy: PersonDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: Number, nullable: true, description: "Open pull requests on the repo; null when GitHub can't be read now." })
  openPullRequests?: number | null;

  // What GitHub says about the repo (contracts/github.md, "Repo info").
  @ApiProperty({ type: String, nullable: true, description: 'One or two sentences about the repo, at most 280 characters.' })
  summary: string | null;

  @ApiProperty({ enum: ['auto', 'manual'], nullable: true, description: '`auto`: filled from GitHub, again at each refresh. `manual`: set by someone.' })
  summarySource: 'auto' | 'manual' | null;

  @ApiProperty({ type: String, nullable: true, description: 'Its description on GitHub.' })
  description: string | null;

  @ApiProperty({ type: [String], example: ['TypeScript', 'Go'], description: 'Its main languages, by size, at most 5.' })
  languages: string[];

  @ApiProperty({ type: Object, nullable: true, description: 'The first lines of its README: `{ file, lines }`.' })
  readme: { file: string; lines: string[] } | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the above was last read from GitHub.' })
  infoAt: Date | null;
}

class PullRequestDto {
  @ApiProperty({ example: 14 })
  number: number;

  @ApiProperty({ example: 'https://github.com/acme/app/pull/14' })
  url: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: PR_STATES })
  state: PullRequestState;

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ type: String, nullable: true })
  headSha: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  mergedAt: Date | null;
}

/** Watching a pull request (contracts/github.md, "Watching a pull request"). */
export class WatchDto {
  @ApiProperty({ description: "Watched: failed checks, others' reviews and conflicts wake the conversation." })
  on: boolean;

  @ApiProperty({ type: String, enum: WATCH_STOPS, nullable: true, description: 'Why watching stopped; null while on.' })
  stoppedReason: WatchStop | null;

  @ApiProperty({ description: 'Wakes so far.' })
  wakes: number;

  @ApiProperty({ type: String, nullable: true, description: "Why a wake didn't happen, such as a Mac that stayed offline for a day." })
  note: string | null;
}

export class TaskBranchDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty({ example: '/Engineering/Projects/acme/app' })
  path: string;

  @ApiProperty({ example: 'otterflo/DEV-12-fix-the-login-page' })
  branch: string;

  @ApiProperty({ example: 'main' })
  baseBranch: string;

  @ApiProperty({ type: String, nullable: true })
  pushedSha: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pushedAt: Date | null;

  @ApiProperty({ type: PullRequestDto, nullable: true })
  pullRequest: PullRequestDto | null;

  @ApiProperty({ type: Number, nullable: true, description: "Commits the branch has that baseBranch doesn't; null while it isn't on GitHub or can't be read." })
  commitsAhead?: number | null;

  @ApiProperty({ type: CheckDto, isArray: true, nullable: true, description: "Check runs on the branch's head; null without a head or when GitHub can't be read." })
  checks?: CheckDto[] | null;

  @ApiProperty({ type: WatchDto })
  watch: WatchDto;
}

class ChatPullRequestDto {
  @ApiProperty({ example: 14 })
  number: number;

  @ApiProperty({ example: 'https://github.com/acme/app/pull/14' })
  url: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: PR_STATES })
  state: PullRequestState;

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ type: String, enum: ['passing', 'failing', 'pending'], nullable: true, description: "The checks on its head; null with none, or when GitHub can't be read." })
  checks: 'passing' | 'failing' | 'pending' | null;
}

/** A chat's branch in one repo, for its branch strip (contracts/github.md, "REST for repo work"). */
export class ChatBranchDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty({ example: '/Engineering/Projects/acme/app' })
  path: string;

  @ApiProperty({ example: 'otterflo/chat-4f0e2a77-tidy-the-styles' })
  branch: string;

  @ApiProperty({ example: 'main' })
  baseBranch: string;

  @ApiProperty({ type: Number, nullable: true, description: "Commits ahead of baseBranch; null while it isn't on GitHub or can't be read." })
  ahead: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Commits behind baseBranch; null as for ahead.' })
  behind: number | null;

  @ApiProperty({ type: String, nullable: true })
  pushedSha: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pushedAt: Date | null;

  @ApiProperty({ type: ChatPullRequestDto, nullable: true })
  pullRequest: ChatPullRequestDto | null;

  @ApiProperty({ type: WatchDto })
  watch: WatchDto;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['passing', 'failing', 'pending'],
    description: 'Checks on the pushed head before there is a pull request (contracts/git-changes.md, "Web surfaces"); null with a pull request (its own `checks` say), before a push, or with none.',
  })
  headChecks: 'passing' | 'failing' | 'pending' | null;

  @ApiProperty({ description: "A run's `git_push` card for this branch waits for a person: \"Not pushed · waiting for your OK\"." })
  waitingPush: boolean;
}

export class OpenedPullRequestDto {
  @ApiProperty({ example: 14 })
  number: number;

  @ApiProperty({ example: 'https://github.com/acme/app/pull/14' })
  url: string;

  @ApiProperty({ required: false, description: 'True when one was open for the branch already: that one.' })
  alreadyOpen?: true;
}

export class RunGitUpstreamDto {
  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty({ example: 'https://github.com/acme/app.git', description: 'Where the git proxy fetches from and pushes to.' })
  upstreamUrl: string;

  @ApiProperty({ description: "The `Authorization` header's value for `upstreamUrl`. Never log it; never give it to a sandbox." })
  authorization: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;
}

/** The conversation's branch in the repo, as the API keeps it: the one the run said, or the one it had. */
export class RunGithubBranchDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'otterflo/chat-4f0e2a77-tidy-the-styles' })
  branch: string;

  @ApiProperty({ example: 'main' })
  baseBranch: string;
}

export class WebhookResultDto {
  @ApiProperty({ enum: ['handled', 'ignored', 'duplicate'] })
  status: 'handled' | 'ignored' | 'duplicate';
}

/**
 * `GET /internal/runs/:runId/github/remote` (contracts/run-locations.md, "Repos on a server"): a
 * server's run as the deployment's git proxy takes it. The repos are the run's context's, each
 * with the `gitToken` the server's runner sends.
 */
export class RemoteGitRunDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ format: 'uuid', description: 'The remote runner a lease of which holds the run.' })
  runnerId: string;

  @ApiProperty({ format: 'uuid', description: "The run's workspace: a server keeps its repos' mirrors per workspace." })
  workspaceId: string;

  @ApiProperty({ example: { id: 'claude-code', name: 'Claude Code' } })
  agent: { id: string; name: string };

  @ApiProperty({ example: { userId: '…', name: 'Alex Morgan' } })
  person: { userId: string; name: string };

  @ApiProperty({ type: String, nullable: true, enum: ['allowed', 'ask', 'off'], description: "The run's rule for `git_push`, with its mode; null: no rule, so it is Allowed." })
  gitPush: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['allowed', 'ask', 'off'],
    description: "The run's rule for `git_force_push`, with its mode: a push that rewrites the branch follows the stricter of it and `gitPush`. Null: no rule, so it asks.",
  })
  gitForcePush: string | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    example: { write: ['/Engineering/app/src/pricing'], shared: [] },
    description: "A helper's scope, as its context's `swarm.helper.scope` has it: the proxy holds its pushes to it. Null for any other run.",
  })
  helperScope: { write: string[]; shared: string[] } | null;

  @ApiProperty({
    type: Object,
    isArray: true,
    description: "The context's `repos`. A helper's run lists them only when the proxy asks with `?scopes=1`, saying it holds a helper's pushes to its scope.",
  })
  repos: unknown[];
}

/** `POST /internal/runs/:runId/github/push-approval`: a push of a server's run, held for its person's answer. */
export class PushApprovalRequestDto {
  @ApiProperty({ example: 'Push 2 commits to otterflo/ENG-1-fix-login' })
  @IsString()
  @MaxLength(200)
  title: string;

  @ApiProperty({ example: 'Claude Code wants to push 2 commits to acme/app on GitHub, on the branch otterflo/ENG-1-fix-login.' })
  @IsString()
  @MaxLength(500)
  details: string;

  @ApiProperty({ type: Object, description: 'As the proxy sends it for its own runs: repo, branch, baseBranch, commits, files, forced…' })
  @IsObject()
  input: Record<string, unknown>;

  @ApiProperty({
    required: false,
    type: [String],
    description: `A helper's push only: every file the push's own commits change, a merge commit's with what it changes itself, as the proxy checked them against its scope (never the branch's diff), at most ${PUSHED_FILES.max} of them. Missing for a helper's push: refused.`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PUSHED_FILES.max)
  @IsString({ each: true })
  @MaxLength(PUSHED_FILES.nameLength, { each: true })
  pushedFiles?: string[];

  @ApiProperty({ required: false, description: 'How many files the push changes in all: more than `pushedFiles` lists, it is refused.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  pushedFileCount?: number;
}

export class PushApprovalDto {
  @ApiProperty({ enum: ['allow_once', 'always_allow', 'deny'] })
  decision: 'allow_once' | 'always_allow' | 'deny';

  @ApiProperty({ type: String, nullable: true })
  message: string | null;

  @ApiProperty({ description: 'Nobody answered in time (`decision` is deny).' })
  expired: boolean;

  @ApiProperty({
    required: false,
    enum: ['scope', 'stopped'],
    description:
      "Otterflo refused the push itself, asking nobody: `scope`, a helper's push outside its scope (or one whose files can't be checked); `stopped`, a push of a run someone stopped, which no card can ask about. `message` is the refusal in the proxy's words. Left out when a person answered or nobody did in time.",
  })
  refused?: 'scope' | 'stopped';
}
