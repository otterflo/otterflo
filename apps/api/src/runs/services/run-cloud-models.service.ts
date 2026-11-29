import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CloudModelsService } from '../../model-providers/services/cloud-models.service.js';
import { RunsService } from './runs.service.js';

/**
 * A run on Otterflo Cloud's models: its token stops at the cloud once the run's last event is
 * stored (contracts/cloud-services.md, "How a run uses it", step 3). Safe to repeat; it throws
 * only while the cloud can't be reached, so the listener is tried again.
 */
@Injectable()
export class RunCloudModelsService implements OnModuleInit {
  constructor(
    private readonly runs: RunsService,
    private readonly cloudModels: CloudModelsService,
  ) {}

  onModuleInit(): void {
    this.runs.onRunEnded((event) => this.cloudModels.endRun(event.runId));
  }
}
