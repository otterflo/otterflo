import { ApiProperty } from '@nestjs/swagger';

export class HealthDto {
  @ApiProperty({ example: 'ok' })
  status: 'ok';
}

export type ReadinessCheck = 'ok' | 'failing';

class ReadinessChecksDto {
  @ApiProperty({ enum: ['ok', 'failing'], description: 'Postgres answers.' })
  database: ReadinessCheck;

  @ApiProperty({ enum: ['ok', 'failing'], description: "Every migration of this build is applied (newer ones a later release ran don't count)." })
  migrations: ReadinessCheck;

  @ApiProperty({ enum: ['ok', 'failing'], description: "Better Auth's schema check passes, so sign-in works." })
  auth: ReadinessCheck;

  @ApiProperty({ enum: ['ok', 'failing'], description: 'Redis answers.' })
  redis: ReadinessCheck;

  @ApiProperty({ enum: ['ok', 'failing'], description: 'The storage service answers its /health.' })
  storage: ReadinessCheck;
}

/** `GET /ready`: `200` when every check is `ok`, else `503` with the same body. */
export class ReadinessDto {
  @ApiProperty({ enum: ['ready', 'not_ready'] })
  status: 'ready' | 'not_ready';

  @ApiProperty({ type: ReadinessChecksDto })
  checks: ReadinessChecksDto;

  @ApiProperty({ example: 0, description: "This build's migrations the database hasn't run." })
  pendingMigrations: number;
}
