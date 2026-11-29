import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import type { RunnerRelease } from '../lib/runner-heartbeat.js';
import { RunnerReleasesService } from '../services/runner-releases.service.js';

/** The runner release this server names: what `otterflo-runner update` and the install script download (contracts/run-locations.md, "Install"). */
@ApiTags('Runners')
@Public()
@Controller('v1/runner/release')
export class RunnerReleaseController {
  constructor(private readonly releases: RunnerReleasesService) {}

  @Get()
  @Header('Cache-Control', 'no-cache')
  @ApiOperation({
    summary: 'The runner release to run',
    description: 'No sign-in. `{ version, assets: [{ arch, url, sha256 }], signature }`: Otterflo\'s release key signs the version and each SHA-256, and the runner checks it.',
  })
  @ApiOkResponse({ description: '{ version, assets, signature }' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  release(): Promise<RunnerRelease> {
    return this.releases.release();
  }
}
