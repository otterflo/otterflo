import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { type ActsAs, GITHUB_PROVIDERS, type GithubProviderId } from '../lib/github-provider.js';
import { MOUNT_STATUSES, type MountStatus, PR_STATES, type PullRequestState } from '../lib/github-types.js';
import { CheckDto } from './repo-reads.dto.js';

// --- requests -----------------------------------------------------------------------------------

export class CreateRepoMountDto {
  @ApiProperty({ example: 'acme/app', description: '`owner/name` of a repo the GitHub App can see.' })
  @Trim()
  @IsString()
  @Length(3, 140)
  repo: string;

  @ApiProperty({ example: '/Engineering/projects/acme/app', description: 'The workspace path: a team folder, then at least one folder name.' })
  @Trim()
  @IsString()
  @Length(2, 4096)
  path: string;
}

export class RunGitUpstreamRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all')
  mountId: string;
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

  @ApiProperty({ example: '/Engineering/projects/acme/app' })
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

  @ApiProperty({ type: PersonDto, nullable: true })
  createdBy: PersonDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: Number, nullable: true, description: "Open pull requests on the repo; null when GitHub can't be read now." })
  openPullRequests?: number | null;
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

export class TaskBranchDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty({ example: '/Engineering/projects/acme/app' })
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

export class WebhookResultDto {
  @ApiProperty({ enum: ['handled', 'ignored', 'duplicate'] })
  status: 'handled' | 'ignored' | 'duplicate';
}
