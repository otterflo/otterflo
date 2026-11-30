import { Controller, Get, Header, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { HealthDto, ReadinessDto } from '../dto/health.dto.js';
import { ReadinessService } from '../services/readiness.service.js';

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(private readonly readiness: ReadinessService) {}

  @Get('health')
  @Public()
  @ApiOperation({ summary: 'Liveness check', description: 'The process answers. It touches nothing else.' })
  @ApiOkResponse({ type: HealthDto })
  health(): HealthDto {
    return { status: 'ok' };
  }

  @Get('ready')
  @Public()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Readiness check',
    description: "This instance can serve: Postgres with this build's migrations applied, Better Auth's schema, Redis and the storage service. Blue/green deploys switch on it.",
  })
  @ApiOkResponse({ type: ReadinessDto })
  @ApiServiceUnavailableResponse({ type: ReadinessDto, description: 'A check is failing; the body says which.' })
  async ready(@Res({ passthrough: true }) res: Response): Promise<ReadinessDto> {
    const answer = await this.readiness.check();
    if (answer.status !== 'ready') res.status(503);
    return answer;
  }
}
