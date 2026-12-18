import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

/** The person's GitHub account, never a token (contracts/github-accounts.md, "REST (product API)"). */
export class GithubConnectionDto {
  @ApiProperty({ example: 'alexmorgan' })
  login: string;

  @ApiProperty({ nullable: true, type: String })
  name: string | null;

  @ApiProperty({ nullable: true, type: String })
  avatarUrl: string | null;

  @ApiProperty({ description: "GitHub's numeric id of the account, as text." })
  githubUserId: string;

  @ApiProperty({ format: 'date-time' })
  connectedAt: string;

  @ApiProperty({ enum: ['active', 'needs_reconnect'] })
  status: 'active' | 'needs_reconnect';

  @ApiProperty({ enum: ['revoked', 'expired', 'refresh_failed'], nullable: true, type: String })
  statusReason: 'revoked' | 'expired' | 'refresh_failed' | null;
}

/** `GET /v1/me/github`: the person's own GitHub account. Named apart from the installation's `GithubAccountDto` (github.dto.ts), whose OpenAPI schema it would otherwise share. */
export class MyGithubAccountDto {
  @ApiProperty({ description: 'Whether people can connect their GitHub account on this server now.' })
  available: boolean;

  @ApiProperty({ enum: ['github_not_set_up', 'no_oauth_client', 'service_off', 'cloud_unreachable'], nullable: true, type: String })
  reason: 'github_not_set_up' | 'no_oauth_client' | 'service_off' | 'cloud_unreachable' | null;

  @ApiProperty({ enum: ['direct', 'cloud', 'fake'], nullable: true, type: String })
  provider: 'direct' | 'cloud' | 'fake' | null;

  @ApiProperty({ type: GithubConnectionDto, nullable: true })
  connection: GithubConnectionDto | null;
}

export class ConnectGithubDto {
  @ApiProperty({ description: 'The web page to come back to: a path of the web app, starting `/w/`.', example: '/w/acme/settings/connected-accounts' })
  @IsString()
  @MaxLength(2000)
  returnTo: string;
}

export class ConnectGithubAnswerDto {
  @ApiProperty({ description: "Where the browser goes next: GitHub's authorize page, or Otterflo Cloud's confirmation page." })
  url: string;
}
