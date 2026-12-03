import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { SESSION_END_REASONS, SESSION_KINDS, SESSION_STATES, type SessionEndReason, type SessionKind, type SessionState } from '../lib/session-types.js';

class SessionPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class SessionAgentDto {
  @ApiProperty({ example: 'opencode' })
  id: string;

  @ApiProperty({ example: 'OpenCode' })
  name: string;
}

/** A session (contracts/agent-runs.md, "Sessions"): a chat or a task plus its person, whose runs share one sandbox. */
export class SessionDto {
  @ApiProperty({ format: 'uuid', description: 'A session that starts over (Start fresh, a new folder) gets a new one.' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ enum: SESSION_KINDS })
  kind: SessionKind;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12' })
  taskId: string | null;

  @ApiProperty({ type: SessionPersonDto, description: 'Whom its runs act for. Only they see it.' })
  person: SessionPersonDto;

  @ApiProperty({
    enum: SESSION_STATES,
    description:
      '`resuming`: a run is starting it; `ready`: its sandbox is running; `paused`: its sandbox is paused between runs; `gone`: it ended.',
  })
  state: SessionState;

  @ApiProperty({ type: SessionAgentDto, description: 'The agent of its last run.' })
  agent: SessionAgentDto;

  @ApiProperty({ type: String, nullable: true, example: '/Marketing/projects/Spring launch', description: 'The folder its sandbox holds a copy of, or null.' })
  folder: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  lastRunId: string | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'When a run last started or ended in it.' })
  lastUsedAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When its state began, such as when it paused ("Paused since 4:12 PM"): its last change, since a report that changes nothing is not saved.',
  })
  stateSince: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: '`lastUsedAt` plus SESSION_TTL_HOURS, or null once it is gone.' })
  expiresAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt: Date | null;

  @ApiProperty({ enum: SESSION_END_REASONS, nullable: true })
  endReason: SessionEndReason | null;
}

/** `GET /v1/chats/:chatId/session` and `GET /v1/tasks/:taskId/session`. */
export class SessionEnvelopeDto {
  @ApiProperty({ type: SessionDto, nullable: true, description: "The caller's own live session, or null." })
  session: SessionDto | null;
}

/** `POST /internal/sessions/:sessionId/state`: what became of a session's sandbox, from the runner. */
export class SessionStateReportDto {
  @IsIn(SESSION_STATES)
  state: SessionState;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  sandboxId?: string | null;

  @ApiPropertyOptional({ description: 'With `gone`: `expired` or `sandbox_lost` (the default).' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  reason?: string | null;
}
