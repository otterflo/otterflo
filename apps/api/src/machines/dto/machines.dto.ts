import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import {
  MACHINE_END_REASONS,
  MACHINE_OFF_REASONS,
  MACHINE_STATES,
  type MachineEndReason,
  type MachineOffReason,
  type MachineSignIn,
  type MachineState,
} from '../lib/machine-types.js';

class MachinePersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class MachineAccountDto {
  @ApiProperty({ type: String, nullable: true, example: 'claude.ai' })
  method: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'alex@acme.example' })
  email: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Max' })
  plan: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: "The latest date Claude Code expects its sign-in to end, or null when it doesn't say." })
  loginExpiresAt: string | null;
}

class MachineOffDto {
  @ApiProperty({ enum: MACHINE_OFF_REASONS, description: '`server`: this server stopped offering cloud machines; `workspace`: the workspace turned Claude Code off.' })
  reason: MachineOffReason;

  @ApiProperty({ type: String, format: 'date-time' })
  since: Date;

  @ApiProperty({ type: String, format: 'date-time', description: 'It is deleted then, with a sign-out first, unless it is turned back on.' })
  deletesAt: Date;

  @ApiProperty({ example: "Your cloud machine is off because this workspace turned Claude Code off. It's deleted on December 5, 2026 unless it's turned back on." })
  message: string;
}

/** A person's cloud machine (contracts/agent-runs.md, "Machine"). */
export class MachineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ type: MachinePersonDto, description: 'Whose machine it is. Only they see it.' })
  person: MachinePersonDto;

  @ApiProperty({ enum: MACHINE_STATES })
  state: MachineState;

  @ApiProperty({ enum: ['signed_out', 'signing_in', 'signed_in'], description: '`signing_in` while a sign-in terminal is open.' })
  signIn: MachineSignIn;

  @ApiProperty({ type: MachineAccountDto, nullable: true, description: 'From the last account probe, while signed in. Never a token or a credential.' })
  account: MachineAccountDto | null;

  @ApiProperty({ type: String, nullable: true, example: '2.1.330' })
  claudeCodeVersion: string | null;

  @ApiProperty({ type: [String], description: 'Its runs going now.' })
  runs: string[];

  @ApiProperty({ type: String, format: 'date-time', description: 'When a run or a sign-in last started or ended in it.' })
  lastUsedAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: '`lastUsedAt` plus the retention, or null once it is gone.' })
  expiresAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: MachineOffDto, nullable: true, description: 'While the server or the workspace turned machines off: it is paused, takes no runs, and is deleted after 7 days still off.' })
  off: MachineOffDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt: Date | null;

  @ApiProperty({ enum: MACHINE_END_REASONS, nullable: true })
  endReason: MachineEndReason | null;
}

export class MachineEnvelopeDto {
  @ApiProperty({ type: MachineDto, nullable: true, description: 'Your machine in the workspace (or the one that went last, `gone`), or null.' })
  machine: MachineDto | null;

  @ApiProperty({ description: 'Whether this server offers cloud machines (`MACHINES`). Clients show nothing of them when it does not.' })
  offered: boolean;
}

class TerminalRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'It closes then, 10 minutes after it opened.' })
  expiresAt: Date;
}

export class SignInDto {
  @ApiProperty({ type: TerminalRefDto })
  terminal: TerminalRefDto;
}

/** Keystrokes as UTF-8 text, or the terminal's size. */
export class TerminalInputDto {
  @ApiPropertyOptional({ description: 'What the person typed: at most 4 KiB.', example: 'code#state\r' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  data?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000, example: 120 })
  @ValidateIf((input: TerminalInputDto) => input.rows !== undefined || input.cols !== undefined)
  @IsInt()
  @Min(1)
  @Max(1000)
  cols?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000, example: 40 })
  @ValidateIf((input: TerminalInputDto) => input.rows !== undefined || input.cols !== undefined)
  @IsInt()
  @Min(1)
  @Max(1000)
  rows?: number;
}

/**
 * The runner's report, passed on by the API instance it reached to the one holding the machine's
 * terminal (`POST /internal/machines/:machineId/terminals/:terminalId/report`); `gone` when the machine went.
 */
export class TerminalReportDto {
  @IsOptional()
  @IsBoolean()
  gone?: boolean;

  @IsOptional()
  @IsIn(['signed_out', 'signed_in'])
  signIn?: 'signed_out' | 'signed_in';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  terminal?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  error?: string;
}

/** What the runner says became of a machine (`POST /internal/machines/:machineId/state`). */
export class MachineStateReportDto {
  @IsOptional()
  @IsIn(MACHINE_STATES)
  state?: MachineState;

  @IsOptional()
  @IsIn(['signed_out', 'signed_in'])
  signIn?: 'signed_out' | 'signed_in';

  @IsOptional()
  @ValidateIf((_report: MachineStateReportDto, value: unknown) => value !== null)
  @IsObject()
  account?: Record<string, unknown> | null;

  @IsOptional()
  @ValidateIf((_report: MachineStateReportDto, value: unknown) => value !== null)
  @IsString()
  @MaxLength(100)
  claudeCodeVersion?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  reason?: string;

  /** A sign-in terminal that didn't open. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  terminal?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  error?: string;
}
