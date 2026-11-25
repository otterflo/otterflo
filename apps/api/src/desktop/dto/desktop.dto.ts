import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { CHALLENGE_PATTERN, DEVICE_MAX_LENGTH } from '../lib/desktop-sign-in.js';

export class CreateDesktopGrantDto {
  @ApiProperty({
    description: 'The PKCE S256 challenge from the sign-in link: base64url of the SHA-256 of the app’s verifier, 43 characters.',
    example: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  })
  @IsString()
  @Matches(CHALLENGE_PATTERN, { message: 'challenge must be a PKCE S256 challenge (43 base64url characters)' })
  challenge: string;

  @ApiProperty({
    description: `The device name from the sign-in link, as the person saw it: trimmed, 1 to ${DEVICE_MAX_LENGTH} characters.`,
    example: 'Priya’s Mac',
  })
  @IsString()
  // Checked properly (trimmed length, characters) by the service; this only bounds the input.
  @MaxLength(256)
  device: string;
}

export class DesktopGrantDto {
  @ApiProperty({ description: 'Single-use. The page hands it to the app in otterflo://signed-in?code=…&state=…' })
  code: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Codes work for 2 minutes.' })
  expiresAt: Date;
}

export class DesktopTokenRequestDto {
  @ApiProperty({ description: 'The code from otterflo://signed-in.' })
  @IsString()
  @MaxLength(256)
  code: string;

  @ApiProperty({ description: 'The PKCE verifier the challenge was made from (RFC 7636: 43 to 128 characters).' })
  @IsString()
  @MaxLength(256)
  verifier: string;
}

export class DesktopUserDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'Priya Shah' })
  name: string;

  @ApiProperty({ example: 'priya@fernway.example' })
  email: string;
}

export class DesktopTokenDto {
  @ApiProperty({
    description:
      'A bearer token for the new session (`ofd_…`): send it as `Authorization: Bearer <token>`. ' +
      'Keep it like a password; signing out is POST /api/auth/sign-out with it.',
  })
  token: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'When the session ends unless it is used: it refreshes like any other session.' })
  expiresAt: Date;

  @ApiProperty({ type: DesktopUserDto })
  user: DesktopUserDto;
}
