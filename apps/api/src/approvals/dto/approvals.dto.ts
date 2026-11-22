import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PersonRefDto } from '../../runs/dto/runs.dto.js';
import { APPROVAL_DECISIONS, APPROVAL_STATUSES, type ApprovalDecision, type ApprovalStatus } from '../entities/approval.entity.js';

export class DecideApprovalDto {
  @ApiProperty({ enum: APPROVAL_DECISIONS, description: '`always_allow` also allows this tool for the caller from now on, in this workspace.' })
  @IsIn(APPROVAL_DECISIONS)
  decision: ApprovalDecision;

  @ApiPropertyOptional({ maxLength: 2000, example: 'Not this file. Use the Q4 one.', description: "With `deny`, it goes back to the agent as the reason." })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

class ApprovalRunDto {
  @ApiProperty({ enum: ['chat', 'task'] })
  kind: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12' })
  taskId: string | null;

  @ApiProperty({ example: { id: 'otterflo', name: 'Otterflo' } })
  agent: { id: string; name: string };
}

export class ApprovalDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ example: 'write_file' })
  tool: string;

  @ApiProperty({ example: 'Save plan.md' })
  title: string;

  @ApiProperty({ example: 'Otterflo wants to save /Marketing/plan.md.' })
  details: string;

  @ApiProperty({ type: 'object', additionalProperties: true, description: 'The tool input, with secrets removed.' })
  input: Record<string, unknown>;

  @ApiProperty({ type: PersonRefDto, description: 'The person the run acts for. Only they can decide.' })
  requestedFor: PersonRefDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({
    enum: APPROVAL_STATUSES,
    description: '`canceled`: the run ended before anyone answered. `expired`: nobody answered a tool call the MCP server held, in time.',
  })
  status: ApprovalStatus;

  @ApiProperty({ enum: APPROVAL_DECISIONS, nullable: true })
  decision: ApprovalDecision | null;

  @ApiProperty({ type: String, nullable: true })
  message: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Set when the MCP server holds the agent\'s tool call for this approval: after this, the agent gets an error and the approval expires. ' +
      'Null when the run waits as long as it takes.',
  })
  expiresAt: Date | null;

  @ApiProperty({ type: ApprovalRunDto, description: 'Where the run came from, for the Inbox.' })
  run: ApprovalRunDto;
}

const STATUS_FILTERS = [...APPROVAL_STATUSES, 'all'] as const;

export class ListApprovalsQuery {
  @ApiPropertyOptional({ enum: STATUS_FILTERS, default: 'pending' })
  @IsOptional()
  @IsIn(STATUS_FILTERS)
  status?: ApprovalStatus | 'all';
}
