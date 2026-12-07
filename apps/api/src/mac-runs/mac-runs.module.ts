import { Module } from '@nestjs/common';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SwarmsModule } from '../swarms/swarms.module.js';
import { FinishInCloudController } from './controllers/finish-in-cloud.controller.js';
import { FinishInCloudService } from './services/finish-in-cloud.service.js';

/**
 * Runs on a person's own Mac (contracts/remote-runners.md, "A person's Mac"): the Macs themselves
 * are runners (RunnersModule), and their runs are ordinary runs (RunsModule). This module holds
 * "Finish in Otterflo cloud", which carries a waiting Mac run on in the cloud (W119).
 */
@Module({
  imports: [RunsModule, AgentSettingsModule, ModelProvidersModule, SwarmsModule],
  controllers: [FinishInCloudController],
  providers: [FinishInCloudService],
})
export class MacRunsModule {}
