import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { TEAM_PLUGIN_MODES, type TeamPluginMode } from '../lib/team-plugins.js';

/** One entry of who can use a workspace account: a team, whole (`folder` null) or one folder in it. */
export class UsedByEntryDto {
  @ApiProperty({ format: 'uuid' })
  teamId: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '/Sales/Leads' })
  folder?: string | null;
}

/** POST …/plugins/accounts/connect (W121a). */
export class ConnectAccountDto {
  @ApiProperty({ example: 'notion', description: "The connect service's provider id, as the catalog lists it." })
  @IsString()
  @MaxLength(40)
  provider: string;

  @ApiProperty({ enum: ['me', 'workspace'], description: '`me`: yours (anyone). `workspace`: the workspace’s (owners and admins).' })
  @IsIn(['me', 'workspace'])
  owner: 'me' | 'workspace';

  @ApiPropertyOptional({ type: [UsedByEntryDto], description: 'Required for `workspace`; refused for `me`.' })
  @IsOptional()
  @IsArray()
  usedBy?: UsedByEntryDto[];

  @ApiPropertyOptional({ example: 'Acme support inbox', description: "Its own name, one line, 1 to 60 characters, unique for the provider here in any case. Left out: the default (\"Sam's LinkedIn\", \"Acme LinkedIn\"). 409 when taken." })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  name?: string;
}

/** POST …/plugins/accounts/key ("With a key"). */
export class ConnectWithKeyDto extends ConnectAccountDto {
  @ApiProperty({ description: "The provider's key: it goes to Otterflo Cloud only, never stored or logged here." })
  @IsString()
  @MaxLength(512)
  apiKey: string;
}

/** POST …/plugins/accounts/imap (W123): the connect service's mail login, plus who owns it and who uses it. */
export class ConnectMailboxDto {
  @ApiProperty({ enum: ['me', 'workspace'] })
  @IsIn(['me', 'workspace'])
  owner: 'me' | 'workspace';

  @ApiPropertyOptional({ type: [UsedByEntryDto] })
  @IsOptional()
  @IsArray()
  usedBy?: UsedByEntryDto[];

  @ApiProperty({ example: 'sales@acme.example' })
  @IsString()
  @MaxLength(254)
  email: string;

  @ApiPropertyOptional({ example: 'Acme Sales' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiProperty({ description: 'The app password. Never returned.' })
  @IsString()
  @MaxLength(512)
  password: string;

  @ApiProperty({ example: { host: 'imap.acme.example', port: 993, security: 'tls', username: 'sales@acme.example' } })
  @IsObject()
  imap: Record<string, unknown>;

  @ApiPropertyOptional({ example: { host: 'smtp.acme.example', port: 465, security: 'tls' } })
  @IsOptional()
  @IsObject()
  smtp?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Test only: run the checks and keep nothing.' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional({ example: 'Acme support inbox', description: "Its own name, one line, 1 to 60 characters, unique for the provider here in any case. Left out: the default (\"Sam's LinkedIn\", \"Acme LinkedIn\"). 409 when taken." })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  name?: string;
}

/** PATCH /v1/plugins/accounts/:accountId. */
export class UpdateAccountDto {
  @ApiPropertyOptional({
    enum: ['me', 'workspace'],
    description:
      'Moves it (P20): `workspace` shares it with the team (owners and admins, their own account; `usedBy` required), `me` makes it the caller’s own (who connected it, or an owner or admin). Someone else’s own account is never taken. Its name and rules stay.',
  })
  @IsOptional()
  @IsIn(['me', 'workspace'])
  owner?: 'me' | 'workspace';

  @ApiPropertyOptional({ example: "Sam's LinkedIn", description: 'Its new name: one line, 1 to 60 characters, unique for the provider here in any case (409 when taken).' })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  name?: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', nullable: true }, example: { send: 'allowed', delete: 'off' } })
  @IsOptional()
  @IsObject()
  rules?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string', nullable: true },
    description: 'One tool’s rule, by API id, over its ability’s; null puts it back to its ability’s.',
    example: { 'hubspot.contacts.update': 'ask' },
  })
  @IsOptional()
  @IsObject()
  apiRules?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [UsedByEntryDto] })
  @IsOptional()
  @IsArray()
  usedBy?: UsedByEntryDto[];

  @ApiPropertyOptional({ description: 'A direct mailbox’s new app password: checked first. Never returned.' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  password?: string;

  @ApiPropertyOptional({ description: 'A direct mailbox’s `{ imap?, smtp?, displayName? }`: checked first.' })
  @IsOptional()
  @IsObject()
  mail?: Record<string, unknown>;
}

export class ActionsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ format: 'uuid', description: 'An action id: the ones before it.' })
  @IsOptional()
  @IsString()
  before?: string;
}

export class ListAccountsQueryDto {
  @ApiPropertyOptional({ example: 'notion' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  provider?: string;
}

/** GET …/plugins/accounts/default-name: the name the connect dialog starts with. */
export class DefaultNameQueryDto {
  @ApiProperty({ example: 'linkedin' })
  @IsString()
  @MaxLength(40)
  provider: string;

  @ApiProperty({ enum: ['me', 'workspace'] })
  @IsIn(['me', 'workspace'])
  owner: 'me' | 'workspace';
}

/** GET /v1/plugins/accounts/:accountId/owner-change: what moving it would stop (P20's confirm). */
export class OwnerChangeQueryDto {
  @ApiProperty({ enum: ['me', 'workspace'] })
  @IsIn(['me', 'workspace'])
  to: 'me' | 'workspace';

  @ApiPropertyOptional({ description: 'For `workspace`: the team folders picked, comma-separated ids (General when left out).' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  teams?: string;
}

/** GET …/plugins/activity: Lately (contracts/plugins.md, "Activity"). */
export class ActivityQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: "One plugin's id (an account, the GitHub link or a database), for its page." })
  @IsOptional()
  @IsString()
  plugin?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'The `next` of the previous page: items before it.' })
  @IsOptional()
  @IsISO8601()
  before?: string;
}

/** POST …/plugins/requests: Ask an admin (contracts/plugins.md, "Asking an admin"). */
export class RequestPluginDto {
  @ApiProperty({ example: 'notion', description: "A catalog entry's provider." })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{0,39}$/, { message: 'provider is a provider id, such as notion' })
  provider: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The team folder it is for: a team the caller is in (Discover, P13).' })
  @IsOptional()
  @IsUUID()
  teamId?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 280, example: 'So the weekly report agent can pull deal stages and campaign results.' })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  reason?: string | null;
}

/** GET …/plugins/catalog/:provider (P13). */
export class AppPageQueryDto {
  @ApiPropertyOptional({ enum: ['all'], description: '`all`: every API of each group, not the first 20.' })
  @IsOptional()
  @IsIn(['all'])
  apis?: 'all';
}

export const PLUGIN_REQUEST_FILTERS = ['open', 'handled', 'all'] as const;

/** GET …/inbox/plugin-requests. */
export class ListPluginRequestsQueryDto {
  @ApiPropertyOptional({ enum: PLUGIN_REQUEST_FILTERS, default: 'all' })
  @IsOptional()
  @IsIn(PLUGIN_REQUEST_FILTERS)
  status?: (typeof PLUGIN_REQUEST_FILTERS)[number];

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'Only items made (handled ones: marked done or connected) at or after it.' })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** POST …/inbox/plugin-requests/done. */
export class MarkPluginRequestsDoneDto {
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  requestIds?: string[];

  @ApiPropertyOptional({ description: 'Every item still open.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class SetTeamPluginDto {
  @ApiProperty({ enum: TEAM_PLUGIN_MODES, description: '`shared`: a workspace account the team uses. `each_person`: every member connects their own (contracts/plugins.md, "Teamspace plugins").' })
  @IsIn([...TEAM_PLUGIN_MODES])
  mode: TeamPluginMode;
}
