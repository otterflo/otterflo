import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUrl, Length, Matches } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { PROVIDER_KINDS, type ProviderKind } from '../lib/model-catalog.js';

/** Model ids such as `claude-sonnet-5-5`, `gpt-6.2-sol` or `llama3.3:70b`. */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;

export class CreateModelProviderDto {
  @ApiProperty({
    enum: PROVIDER_KINDS,
    example: 'anthropic',
    description: 'A model provider, or a speech provider (`elevenlabs`, `assemblyai`, `deepgram`) that transcribes dictation only (contracts/product-api.md, "Dictation").',
  })
  @IsIn(PROVIDER_KINDS)
  provider: ProviderKind;

  @ApiPropertyOptional({
    description: 'Stored encrypted and never returned. Required except for openai-compatible endpoints that take none.',
    writeOnly: true,
    maxLength: 500,
  })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 500)
  apiKey?: string;

  @ApiPropertyOptional({
    example: 'http://localhost:11434/v1',
    description: 'Required for openai-compatible, optional for openai and the speech providers (a proxy or a regional address), not used by the others.',
  })
  @IsOptional()
  @Trim()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_tld: false }, { message: 'baseUrl must be an http or https URL' })
  baseUrl?: string;

  @ApiPropertyOptional({ example: 'Anthropic (team key)', maxLength: 80, description: "Defaults to the provider's name." })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 80)
  label?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['llama3.3:70b'],
    description: 'The models an openai-compatible endpoint serves. Known providers list their own.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Matches(MODEL_ID_PATTERN, { each: true, message: 'each model must be a model id such as llama3.3:70b' })
  models?: string[];
}

class ModelProviderAdderDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class CloudModelDto {
  @ApiProperty({ example: 'claude-sonnet-5-5' })
  id: string;

  @ApiProperty({ enum: ['anthropic', 'openai'] })
  provider: 'anthropic' | 'openai';

  @ApiProperty({ example: 'Claude Sonnet 5.5' })
  name: string;

  @ApiProperty({ description: "The provider's small, quick model (\"Fast model\")." })
  fast: boolean;

  @ApiProperty({ description: 'The model a workspace on Otterflo Cloud models runs by default.' })
  default: boolean;
}

class CloudAllowanceDto {
  @ApiProperty({ description: "This month's use of the plan's model allowance, at the cloud's rates (micro-dollars)." })
  used: number;

  @ApiProperty({ type: Number, nullable: true, description: 'The allowance; null when the plan has no limit.' })
  limit: number | null;
}

export class CloudModelsDto {
  @ApiProperty({ type: CloudModelDto, isArray: true, description: "The cloud's models, each with its provider." })
  models: CloudModelDto[];

  @ApiProperty({ type: String, nullable: true, description: "The default model's provider's fast model." })
  fastModel: string | null;

  @ApiProperty({
    enum: ['ok', 'plan_limit', 'unavailable'],
    description: "`plan_limit`: the plan's model allowance is used up this month. `unavailable`: the cloud's models can't be reached (or their list was never read). Runs refuse to start on them in both.",
  })
  state: 'ok' | 'plan_limit' | 'unavailable';

  @ApiProperty({ type: CloudAllowanceDto, nullable: true, description: "This month's allowance, or null when it can't be read." })
  allowance: CloudAllowanceDto | null;
}

export class ModelProviderDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: PROVIDER_KINDS })
  provider: ProviderKind;

  @ApiProperty({ example: 'Anthropic' })
  label: string;

  @ApiProperty({ type: String, nullable: true })
  baseUrl: string | null;

  @ApiProperty({ type: String, isArray: true, example: ['claude-sonnet-5-5', 'claude-opus-5-5'] })
  models: string[];

  @ApiProperty({ description: "True for the provider that serves the workspace's default model." })
  isDefault: boolean;

  @ApiProperty({ description: 'Whether a key is stored. The key itself is never returned.' })
  hasKey: boolean;

  @ApiProperty({
    type: ModelProviderAdderDto,
    nullable: true,
    description: 'Who added it. Null for providers added before this was recorded, or when that person was deleted.',
  })
  addedBy: ModelProviderAdderDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null for the Included and Otterflo Cloud rows.' })
  createdAt: Date | null;

  @ApiPropertyOptional({
    description:
      'Only on the read-only rows: Included (id "included", the deployment\'s included models) and Otterflo Cloud (id "cloud"), for a workspace without a provider of its own (contracts/agent-runs.md, "Model resolution and included models").',
  })
  included?: true;

  @ApiPropertyOptional({
    type: CloudModelsDto,
    description:
      'Only on the read-only Otterflo Cloud row (id "cloud"): the cloud\'s models with their providers, and the plan\'s allowance (contracts/cloud-services.md, "Models"). Its `models` lists ids of both providers.',
  })
  cloud?: CloudModelsDto;
}
