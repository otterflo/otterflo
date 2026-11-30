import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** One entry of who can use a workspace account: a team, whole (`folder` null) or one folder in it. */
export class UsedByEntryDto {
  @ApiProperty({ format: 'uuid' })
  teamId: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '/Sales/Leads' })
  folder?: string | null;
}

/** POST …/plugins/accounts/connect (W121a). */
export class ConnectAccountDto {
  @ApiProperty({ example: 'linkedin', description: "The connect service's provider id, as the catalog lists it." })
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
}

/** POST …/plugins/accounts/key ("With a key"). */
export class ConnectWithKeyDto extends ConnectAccountDto {
  @ApiProperty({ description: "The provider's key: it goes to Otterflo Cloud only, never stored or logged here." })
  @IsString()
  @MaxLength(512)
  apiKey: string;
}

/** POST …/plugins/accounts/client-credentials: a merchant's own app (Shopify), by its client id and secret. */
export class ConnectWithClientCredentialsDto extends ConnectAccountDto {
  @ApiPropertyOptional({ example: 'acme.myshopify.com', description: "Shopify: the store's myshopify.com address (its name alone, or its admin address, is read as that)." })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  shop?: string;

  @ApiProperty({ description: "The app's client ID." })
  @IsString()
  @MaxLength(512)
  clientId: string;

  @ApiProperty({ description: "The app's client secret: it goes to Otterflo Cloud only, never stored or logged here." })
  @IsString()
  @MaxLength(4096)
  clientSecret: string;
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
}

/** PATCH /v1/plugins/accounts/:accountId. */
export class UpdateAccountDto {
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', nullable: true }, example: { send: 'allowed', delete: 'off' } })
  @IsOptional()
  @IsObject()
  rules?: Record<string, unknown>;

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
  @ApiPropertyOptional({ example: 'gmail' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  provider?: string;
}
