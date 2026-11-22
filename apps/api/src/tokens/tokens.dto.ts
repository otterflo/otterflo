import { ApiProperty } from '@nestjs/swagger';

export class StorageTokenDto {
  @ApiProperty({ description: 'Ed25519 JWT for the storage service (contracts/access-token.md).' })
  token: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Refresh a minute before this.' })
  expiresAt: Date;

  @ApiProperty({ example: 'http://storage.otterflo.localhost:4300' })
  storageUrl: string;
}

class JwkDto {
  @ApiProperty({ example: 'OKP' })
  kty: string;

  @ApiProperty({ example: 'Ed25519' })
  crv: string;

  @ApiProperty({ description: 'The public key, base64url.' })
  x: string;

  @ApiProperty()
  kid: string;

  @ApiProperty({ example: 'EdDSA' })
  alg: string;

  @ApiProperty({ example: 'sig' })
  use: string;
}

export class JwkSetDto {
  @ApiProperty({ type: JwkDto, isArray: true })
  keys: JwkDto[];
}
