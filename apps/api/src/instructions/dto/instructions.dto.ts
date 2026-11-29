import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { LIMITS, MAX_REASON, SCOPES } from '../lib/instruction-rules.js';

export class InstructionAgentDto {
  @ApiProperty({ example: 'claude-code' }) id: string;
  @ApiProperty({ example: 'Claude Code' }) name: string;
}

export class InstructionAuthorDto {
  @ApiProperty({ nullable: true, type: String, description: 'Null once that person was deleted.' }) userId: string | null;
  @ApiProperty({ example: 'Alex Morgan' }) name: string;
  @ApiProperty({ type: InstructionAgentDto, nullable: true, description: 'The agent that made it for them; null when they did.' }) agent: InstructionAgentDto | null;
  @ApiProperty({ nullable: true, type: String, example: "Alex's Mac" }) device: string | null;
  @ApiProperty({ nullable: true, type: String }) runId: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'The agent connection, for a signed-in agent.' }) connectionId: string | null;
}

export class InstructionLayerDto {
  @ApiProperty({ enum: SCOPES }) scope: string;
  @ApiProperty({ description: 'The text, Markdown. Empty when there is none yet.' }) content: string;
  @ApiProperty({ description: '0 before the first version.' }) version: number;
  @ApiProperty({ nullable: true, type: String }) updatedAt: string | null;
  @ApiProperty({ type: InstructionAuthorDto, nullable: true }) updatedBy: InstructionAuthorDto | null;
}

export class InstructionLayersDto {
  @ApiProperty({ type: InstructionLayerDto, description: '"Instructions for every agent": at most 8,000 characters.' }) workspace: InstructionLayerDto;
  @ApiProperty({ type: InstructionLayerDto, description: 'The caller\'s own: at most 4,000 characters.' }) personal: InstructionLayerDto;
}

export class PutInstructionsDto {
  @ApiProperty({ description: 'The whole new text, Markdown.' })
  @IsString()
  @MaxLength(LIMITS.workspace + 1)
  content: string;

  @ApiPropertyOptional({ description: 'The version this is based on; a newer one answers 409.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  baseVersion?: number;
}

export class InstructionVersionDto {
  @ApiProperty() version: number;
  @ApiProperty() content: string;
  @ApiProperty({ nullable: true, type: String }) reason: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'A restore: the version it brought back.' }) restoredFrom: number | null;
  @ApiProperty() createdAt: string;
  @ApiProperty({ type: InstructionAuthorDto }) createdBy: InstructionAuthorDto;
  @ApiProperty({ nullable: true, description: 'Who approved an agent\'s change: `{ userId, name }`.' }) approvedBy: { userId: string; name: string } | null;
}

export class InstructionVersionsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RestoreInstructionsDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version: number;
}

export class DecideInstructionsRequestDto {
  @ApiPropertyOptional({ maxLength: 500, description: 'Said to the asker with the answer.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}

export class InstructionsInboxQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'handled', 'all'], default: 'all' })
  @IsOptional()
  @IsIn(['open', 'handled', 'all'])
  status?: 'open' | 'handled' | 'all';

  @ApiPropertyOptional({ description: 'Only items asked (open) or handled at or after it.' })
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

export class MarkInstructionsDoneDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  requestIds?: string[];

  @ApiPropertyOptional({ description: 'Mark all done.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class SuggestInstructionsDto {
  @ApiProperty({ enum: ['workspace', 'team'] })
  @IsIn(['workspace', 'team'])
  scope: 'workspace' | 'team';

  @ApiPropertyOptional({ description: 'The team, for `team`: one the caller is on.' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiProperty({ description: 'The whole new text, Markdown.' })
  @IsString()
  @MaxLength(LIMITS.team + 1)
  content: string;

  @ApiPropertyOptional({ description: 'The version this is based on; a newer one answers 409.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  baseVersion?: number;

  @ApiProperty({ maxLength: MAX_REASON, description: 'One sentence the approvers read.' })
  @IsString()
  @MaxLength(MAX_REASON)
  reason: string;
}

export class SuggestedInstructionsDto {
  @ApiProperty() requestId: string;
  @ApiProperty({ example: "Dana Brooks or another admin approves changes to the workspace's instructions. It waits in their Inbox; carry on." }) message: string;
}

export class InstructionsRequestDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['instructions_request', 'instructions_outcome'], description: 'A request the caller may answer, or the outcome of their own.' }) kind: string;
  @ApiProperty({ enum: ['workspace', 'team'] }) scope: string;
  @ApiProperty({ nullable: true, description: '`{ id, name }` for a team\'s instructions.' }) team: { id: string; name: string } | null;
  @ApiProperty({ description: 'The change as lines: `- ` removed, `+ ` added, two spaces kept, `…` kept lines left out.' }) diff: string;
  @ApiProperty() reason: string;
  @ApiProperty({ description: '`{ person: { userId, name }, agent: { id, name } | null, device, runId }`.' })
  asker: { person: { userId: string; name: string }; agent: { id: string; name: string } | null; device: string | null; runId: string | null };
  @ApiProperty({ enum: ['pending', 'approved', 'denied', 'expired'] }) status: string;
  @ApiProperty({ nullable: true }) decidedBy: { userId: string; name: string } | null;
  @ApiProperty({ nullable: true, type: String }) message: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'The version approving it made.' }) version: number | null;
  @ApiProperty() createdAt: string;
  @ApiProperty() expiresAt: string;
  @ApiProperty({ nullable: true, type: String, description: 'A request: when it was answered or expired. An outcome: when the asker marked it done.' }) handledAt: string | null;
  @ApiProperty({ nullable: true, type: String }) doneAt: string | null;
}
