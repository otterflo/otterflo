import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, Length, Matches } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { DEVICE_CODE_KINDS, type DeviceCodeKind, RUNNER_ARCH, RUNNER_NAME, RUNNER_OS, RUNNER_VERSION } from '../lib/device-codes.js';

/** `POST /v1/runner/device-codes`: what the runner says it is. */
export class AskDeviceCodeDto {
  @ApiProperty({ example: 'alex-server', maxLength: 60, description: 'The name it will have, which the page lets the person change.' })
  @Trim()
  @IsString()
  @Matches(RUNNER_NAME, { message: 'name must be 1 to 60 characters, without control characters' })
  name: string;

  @ApiProperty({ example: 'linux' })
  @IsString()
  @Matches(RUNNER_OS)
  os: string;

  @ApiProperty({ example: 'x86_64' })
  @IsString()
  @Matches(RUNNER_ARCH)
  arch: string;

  @ApiProperty({ example: '0.4.0' })
  @IsString()
  @Matches(RUNNER_VERSION)
  version: string;
}

export class DeviceCodeAnswer {
  @ApiProperty({ example: 'ofdc_Zk3…', description: 'What the runner polls with. Kept secret on the server it runs on.' })
  deviceCode: string;

  @ApiProperty({ example: 'WDJB-MJHT', description: 'What the person types at `verificationUri`.' })
  userCode: string;

  @ApiProperty({ example: 'https://app.otterflo.com/runner' })
  verificationUri: string;

  @ApiProperty({ example: 'https://app.otterflo.com/runner?code=WDJB-MJHT' })
  verificationUriComplete: string;

  @ApiProperty({ example: 600 })
  expiresIn: number;

  @ApiProperty({ example: 5, description: 'Seconds between token polls.' })
  interval: number;
}

/** `GET /v1/runner/device-codes/:userCode`: what asked, for the page. */
export class DeviceCodeRequestDto {
  @ApiProperty({ example: 'alex-server' })
  name: string;

  @ApiProperty({ example: 'linux' })
  os: string;

  @ApiProperty({ example: 'x86_64' })
  arch: string;

  @ApiProperty({ example: '0.4.0' })
  version: string;

  @ApiProperty({ format: 'date-time' })
  askedAt: string;

  @ApiProperty({ type: String, nullable: true, example: '203.0.113.7' })
  askedFrom: string | null;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ enum: ['pending', 'approved', 'denied'], description: 'Answered already: the page shows that instead of the buttons.' })
  status: 'pending' | 'approved' | 'denied';
}

/** `POST /v1/runner/device-codes/:userCode/approve`. */
export class ApproveDeviceCodeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workspaceId: string;

  @ApiProperty({ enum: DEVICE_CODE_KINDS, description: '`server`: Just me (runs I start, on my own plan). `workspace`: a team server (owners and admins).' })
  @IsIn(DEVICE_CODE_KINDS)
  kind: DeviceCodeKind;

  @ApiProperty({ example: 'alex-server', maxLength: 60 })
  @Trim()
  @IsString()
  @Length(1, 60)
  name: string;
}

/** `POST /v1/runner/device-codes/token`. */
export class DeviceTokenDto {
  @ApiProperty({ example: 'ofdc_Zk3…' })
  @IsString()
  @Length(1, 100)
  deviceCode: string;
}

export class RunnerWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Acme' })
  name: string;
}

export class DeviceTokenRunnerDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid', description: 'The same as `workspace.id`.' })
  workspaceId: string;

  @ApiProperty({ type: RunnerWorkspaceDto, description: 'So the runner can say "alex-server is connected to Acme as your server."' })
  workspace: RunnerWorkspaceDto;

  @ApiProperty({ example: 'alex-server' })
  name: string;

  @ApiProperty({ enum: ['server', 'workspace'], description: '`server`: a personal server (Just me). `workspace`: a team server.' })
  kind: DeviceCodeKind;
}

export class DeviceTokenAnswer {
  @ApiProperty({ example: 'ofrn_…', description: 'The runner token, given this once. The runner keeps it in its data folder (0600) and never prints it.' })
  token: string;

  @ApiProperty({ type: DeviceTokenRunnerDto })
  runner: DeviceTokenRunnerDto;
}

/** `GET /v1/runner/me`: the runner a token is, read only. */
export class RunnerSelfDto {
  @ApiProperty({ type: Object, description: '{ id, name, kind, workspaceId, workspace: { id, name }, person: { userId, name } | null, version }' })
  runner: {
    id: string;
    name: string;
    /** `workspace` (a team server), `mac` (a person's Mac) or `server` (a personal server). */
    kind: 'workspace' | 'mac' | 'server';
    workspaceId: string;
    workspace: { id: string; name: string };
    /** Whose it is: a Mac's or a personal server's person; null for a team server. */
    person: { userId: string; name: string } | null;
    /** From its last heartbeat. */
    version: string | null;
  };
}
