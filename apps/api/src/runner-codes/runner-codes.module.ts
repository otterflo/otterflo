import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RunLocationsModule } from '../run-locations/run-locations.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunnerAuthGuard } from '../runners/guards/runner-auth.guard.js';
import { InstallScriptController } from './controllers/install-script.controller.js';
import { RunnerCodesController } from './controllers/runner-codes.controller.js';
import { RunnerSelfController } from './controllers/runner-self.controller.js';
import { RunnerDeviceCode } from './entities/runner-device-code.entity.js';
import { InstallScriptService } from './services/install-script.service.js';
import { RunnerCodesService } from './services/runner-codes.service.js';
import { RunnerSelfService } from './services/runner-self.service.js';

/**
 * Servers (contracts/run-locations.md, stream 2): a runner signs in with a code, approved at
 * `<WEB_URL>/runner` for the person themselves (a personal server) or the workspace (a team
 * server); a runner asks who it is and signs itself out (`/v1/runner/me`); and the install script
 * is served for this deployment (`/install/runner`). The runner rows are RunnersModule's; a personal
 * server joins its person's run order (RunLocationsModule).
 */
@Module({
  imports: [TypeOrmModule.forFeature([RunnerDeviceCode]), WorkspacesModule, RunnersModule, RunLocationsModule],
  controllers: [RunnerCodesController, RunnerSelfController, InstallScriptController],
  // RunnerAuthGuard: the runner's own token, for `/v1/runner/me` (RunnersModule's guard, built here with its RunnersService).
  providers: [RunnerCodesService, RunnerSelfService, InstallScriptService, RunnerAuthGuard],
})
export class RunnerCodesModule {}
