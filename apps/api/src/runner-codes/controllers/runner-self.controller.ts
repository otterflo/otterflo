import { Controller, Delete, Get, HttpCode, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { CurrentRunner } from '../../runners/decorators/current-runner.decorator.js';
import type { Runner } from '../../runners/entities/runner.entity.js';
import { RunnerAuthGuard } from '../../runners/guards/runner-auth.guard.js';
import type { RunnerSelfDto } from '../dto/runner-codes.dto.js';
import { RunnerSelfService } from '../services/runner-self.service.js';

/**
 * A runner about itself, with its own token (`Authorization: Bearer ofrn_…`): who it is, read only
 * (`otterflo-runner doctor` and `login`'s check), and signing itself out (`otterflo-runner logout`).
 */
@ApiExcludeController()
@Public()
@UseGuards(RunnerAuthGuard)
@Controller('v1/runner/me')
export class RunnerSelfController {
  constructor(private readonly self: RunnerSelfService) {}

  @Get()
  me(@CurrentRunner() runner: Runner): Promise<RunnerSelfDto> {
    return this.self.me(runner);
  }

  @Delete()
  @HttpCode(204)
  async logout(@CurrentRunner() runner: Runner): Promise<void> {
    await this.self.logout(runner);
  }
}
