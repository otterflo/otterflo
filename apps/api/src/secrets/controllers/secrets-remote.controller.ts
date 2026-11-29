import { Body, Controller, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { CurrentLease } from '../../runners/decorators/current-runner.decorator.js';
import { RunLeaseGuard } from '../../runners/guards/run-lease.guard.js';
import type { LeaseContext } from '../../runners/services/runners.service.js';
import { SecretValuesRequestDto } from '../dto/secrets.dto.js';
import { type RunSecretValues, SecretRunsService } from '../services/secret-runs.service.js';

/**
 * A server's run's secrets (contracts/run-locations.md, "Secrets on a server"): the internal
 * `/internal/runs/:runId/secrets` at a public path, with the run's lease (`Bearer ofrl_…`). A lease
 * opens its own run only, and `secretsOnServers` decides what goes.
 */
@ApiExcludeController()
@Public()
@UseGuards(RunLeaseGuard)
@Controller('v1/runner/runs/:runId/secrets')
export class SecretsRemoteController {
  constructor(private readonly runs: SecretRunsService) {}

  @Post()
  @HttpCode(200)
  // It holds values: no caching anywhere.
  @Header('Cache-Control', 'no-store')
  values(@CurrentLease() lease: LeaseContext, @Body() body: SecretValuesRequestDto): Promise<RunSecretValues> {
    return this.runs.remoteValues(lease, body.refs);
  }
}
