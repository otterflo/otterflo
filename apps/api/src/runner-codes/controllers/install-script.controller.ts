import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { InstallScriptService } from '../services/install-script.service.js';

/** The runner's install script: `curl -fsSL <WEB_URL>/install/runner | sh` (contracts/run-locations.md, "Install"). */
@ApiTags('Runners')
@Public()
@Controller('install')
export class InstallScriptController {
  constructor(private readonly scripts: InstallScriptService) {}

  @Get('runner')
  @Header('Content-Type', 'text/x-shellscript; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: "The runner's install script", description: "No sign-in. The script for this server's own API: it downloads, checks and signs in `otterflo-runner`." })
  @ApiOkResponse({ description: 'A POSIX shell script.' })
  script(): Promise<string> {
    return this.scripts.script();
  }
}
