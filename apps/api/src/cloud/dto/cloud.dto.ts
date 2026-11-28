import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsInt, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** POST /v1/server/cloud/link (contracts/cloud-services.md, "Sign-in and return"). */
export class StartLinkDto {
  @ApiPropertyOptional({ type: [String], example: ['plugins', 'models', 'github', 'storage'], description: 'The services to ask for; all four when left out.' })
  @IsOptional()
  @IsArray()
  services?: string[];
}

/** PUT /v1/server/cloud/key ("Pasting a key"). */
export class PasteCloudKeyDto {
  @ApiProperty({ description: 'A key from Linked servers on app.otterflo.com. Checked with Otterflo Cloud first; sealed; never returned.', example: 'ofck_live_…' })
  @IsString()
  @MaxLength(200)
  key: string;
}

/** PATCH /v1/server/cloud: the server's name at the cloud and its services' switches. */
export class UpdateCloudLinkDto {
  @ApiPropertyOptional({ example: 'Acme' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'boolean' }, example: { storage: false }, description: '`plugins`, `models`, `github`, `storage`: on or off.' })
  @IsOptional()
  @IsObject()
  services?: Record<string, boolean>;
}

/** POST /v1/server/storage-key/kept: the version a copy was kept of. */
export class StorageKeyKeptDto {
  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  version: number;
}
