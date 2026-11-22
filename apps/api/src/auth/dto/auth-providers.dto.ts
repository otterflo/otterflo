import { ApiProperty } from '@nestjs/swagger';

export class AuthProvidersDto {
  @ApiProperty({ description: 'Sign in with Google: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.' })
  google: boolean;
}
