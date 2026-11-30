import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { SIGNUP_MODES, type AllowedKind, type SignupMode } from '../../auth/lib/signup-gate.js';
import { Trim } from '../../common/dto/common.dto.js';

class SignupPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

/** An address or domain on the list server admins keep. */
export class SignupAllowedDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['email', 'domain'] })
  kind: AllowedKind;

  @ApiProperty({ example: 'acme.example', description: 'Lower case. A domain lets every address at it sign up.' })
  value: string;

  @ApiProperty({ type: String, nullable: true, example: "Acme's team" })
  note: string | null;

  @ApiProperty({ type: SignupPersonDto, nullable: true, description: 'Who added it; null once they are gone.' })
  addedBy: SignupPersonDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

class SignupSettingsListsDto {
  @ApiProperty({ type: [String], description: 'SIGNUP_ALLOWED_EMAILS.' })
  emails: string[];

  @ApiProperty({ type: [String], description: 'SIGNUP_ALLOWED_DOMAINS.' })
  domains: string[];
}

/** `GET /v1/server/sign-ups`. */
export class SignupSettingsDto {
  @ApiProperty({ enum: SIGNUP_MODES, description: '`open`: anyone signs up. `invite`: only the lists below, server admins and people with a pending invitation.' })
  mode: SignupMode;

  @ApiProperty({ type: String, nullable: true, description: 'SIGNUP_WAITLIST_URL: where a refused person can join a waitlist.' })
  waitlistUrl: string | null;

  @ApiProperty({ type: SignupSettingsListsDto, description: "The server's settings: read-only here." })
  fromSettings: SignupSettingsListsDto;

  @ApiProperty({ type: [SignupAllowedDto], description: 'The list server admins keep, newest first. It counts only in `invite` mode.' })
  allowed: SignupAllowedDto[];
}

/** `POST /v1/server/sign-ups/allowed`. */
export class AddSignupAllowedDto {
  @ApiProperty({ example: 'acme.example', description: 'An email address, or a domain (`acme.example` or `@acme.example`).' })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(254)
  value: string;

  @ApiPropertyOptional({ example: "Acme's team", maxLength: 200 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  note?: string;
}
