import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { TeamDto } from '../../teams/dto/teams.dto.js';
import type {
  BusinessType,
  CheckId,
  CheckStatus,
  CompanyLink,
  CurrentStep,
  DetectedTool,
  EnrichmentFinding,
  Findings,
  LookupError,
  LookupStatus,
  Steps,
} from '../lib/onboarding-types.js';
import type { SuggestedTeam } from '../lib/team-suggestions.js';

/** A lookup as the caller may see it (contracts/onboarding.md, "Company lookup"). */
export class LookupDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['needs_website', 'running', 'done', 'failed'] })
  status: LookupStatus;

  @ApiProperty({ type: String, nullable: true, example: 'acme.example' })
  domain: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'https://acme.example/' })
  website: string | null;

  @ApiProperty()
  personal: boolean;

  @ApiProperty()
  cached: boolean;

  @ApiProperty()
  pagesRead: number;

  @ApiProperty({ type: Object, isArray: true, description: 'The eight checks, in order: `{ id, status }`.' })
  checks: Array<{ id: CheckId; status: CheckStatus }>;

  @ApiProperty({ description: 'The caller may not see the findings (yet).' })
  held: boolean;

  @ApiProperty({ type: Object, nullable: true, description: 'Null while held. With `preview`, the logo’s URL on this API.' })
  findings: (Findings & { logo: (NonNullable<Findings['logo']> & { preview: string }) | null }) | null;

  @ApiProperty({ type: Object, nullable: true })
  error: LookupError | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null;
}

class SignupCapabilityDto {
  @ApiProperty({ enum: ['open', 'invite'], description: '`invite`: only invited or allowed addresses sign up; others get `SIGNUP_INVITE_ONLY` (contracts/product-api.md, "Sign-ups").' })
  mode: 'open' | 'invite';

  @ApiProperty({ type: String, nullable: true, description: 'Where a refused person can join a waitlist.' })
  waitlistUrl: string | null;
}

export class TurnstileCapabilityDto {
  @ApiProperty({ description: "The widget's public site key." })
  siteKey: string;
}

export class CapabilitiesDto {
  @ApiProperty()
  google: boolean;

  @ApiProperty({ type: SignupCapabilityDto })
  signup: SignupCapabilityDto;

  @ApiProperty({ description: 'The deployment includes models for workspaces without their own: a new workspace has a model from the start.' })
  includedModels: boolean;

  @ApiProperty()
  emailCodes: boolean;

  @ApiProperty()
  enrichment: boolean;

  @ApiProperty({
    type: TurnstileCapabilityDto,
    nullable: true,
    description: 'Cloudflare Turnstile on sign-up: show the widget with this site key and send its token in `x-turnstile-token`. Null: off.',
  })
  turnstile: TurnstileCapabilityDto | null;
}

export class RunRefDto {
  @ApiProperty({ example: 'needs_model' })
  status: string;

  @ApiProperty({ type: String, nullable: true })
  runId: string | null;

  @ApiProperty({ type: String, nullable: true })
  chatId: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  reason?: string | null;
}

export class OnboardingCompanyDto {
  name: string;
  shortName: string;
  /** The workspace's address now: WEB_URL/w/{slug}. */
  slug: string;
  domain: string | null;
  website: string | null;
  description: string | null;
  businessType: BusinessType;
  colors: string[];
  logo: { url: string; path: string | null } | null;
  tools: DetectedTool[];
  enrichment: EnrichmentFinding | null;
  blank: boolean;
  lookupId: string | null;
  folder: string;
  files: string[];
  /** Pages of its own site that its homepage links, at most one of each kind. */
  links: CompanyLink[];
}

/** A workspace's onboarding (contracts/onboarding.md, "Onboarding state"). */
export class OnboardingStateDto {
  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ enum: ['company', 'teams', 'people', 'tools', 'first_result', 'finished'] })
  step: CurrentStep;

  @ApiProperty({ type: Object, example: { company: 'done', teams: 'pending', people: 'pending', tools: 'pending' } })
  steps: Steps;

  @ApiProperty({ type: Object })
  company: OnboardingCompanyDto;

  @ApiProperty({ type: RunRefDto })
  knowledge: RunRefDto;

  @ApiProperty({ type: Object, example: { created: [] } })
  teams: { created: string[] };

  @ApiProperty({ type: Object })
  people: { domain: string | null; domainJoin: boolean };

  @ApiProperty({ type: Object })
  tools: { detected: string[]; sourceId: string | null; uploads: { id: string; path: string } | null };

  @ApiProperty({ type: RunRefDto })
  firstResult: RunRefDto;

  @ApiProperty({ type: Object, example: { usable: false } })
  model: { usable: boolean };

  @ApiProperty({ type: Object })
  timer: { signedUpAt: Date; firstAnswerAt: Date | null; seconds: number | null };

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null;
}

export class JoinableWorkspaceDto {
  id: string;
  name: string;
  slug: string;
  members: number;
}

export class JoinableDto {
  @ApiProperty({ type: String, nullable: true })
  domain: string | null;

  @ApiProperty({ type: Object, isArray: true })
  workspaces: JoinableWorkspaceDto[];
}

export class ResumeDto {
  @ApiProperty({ type: Object, description: '`{ name, email, emailVerified, needsName }`: `needsName` when the name is empty (an account made with an email code and no name).' })
  person: { name: string; email: string; emailVerified: boolean; needsName: boolean };

  @ApiProperty({ type: LookupDto, nullable: true })
  lookup: LookupDto | null;

  @ApiProperty({ type: OnboardingStateDto, nullable: true })
  onboarding: OnboardingStateDto | null;

  @ApiProperty({ type: () => JoinableDto, description: 'As GET /v1/onboarding/joinable.' })
  joinable: JoinableDto;
}

export class TeamSuggestionsDto {
  @ApiProperty({ enum: ['software', 'agency', 'ecommerce', 'healthcare', 'services', 'nonprofit', 'education', 'other'] })
  businessType: BusinessType;

  @ApiProperty({ type: Object, isArray: true })
  suggested: SuggestedTeam[];
}

export class ConfirmedTeamsDto {
  @ApiProperty({ type: Object, isArray: true })
  teams: TeamDto[];

  @ApiProperty({ type: OnboardingStateDto })
  onboarding: OnboardingStateDto;
}

export class DomainJoinDto {
  @ApiProperty({ type: String, nullable: true })
  domain: string | null;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ description: 'The caller can turn it on.' })
  available: boolean;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: Object, nullable: true })
  enabledBy: { userId: string; name: string } | null;

  @ApiProperty({ type: Date, nullable: true })
  enabledAt: Date | null;

  @ApiProperty({ type: Object, isArray: true })
  joins: Array<{ userId: string; name: string; email: string; joinedAt: Date }>;
}

export class PeopleDto {
  @ApiProperty({ type: String, nullable: true })
  domain: string | null;

  @ApiProperty({ type: Object, isArray: true })
  suggested: Array<{ userId: string; name: string; email: string; image: string | null }>;

  @ApiProperty({ type: DomainJoinDto })
  domainJoin: DomainJoinDto;
}

export class JoinedDto {
  id: string;
  name: string;
  slug: string;
  role: 'member';
}

export class UploadsFolderDto {
  @ApiProperty({ type: Object })
  folder: { id: string; path: string };
}
