import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { SecretSettingsController } from './controllers/secret-settings.controller.js';
import { SecretsInternalController } from './controllers/secrets-internal.controller.js';
import { SecretsRemoteController } from './controllers/secrets-remote.controller.js';
import { WorkspaceSecretSettings } from './entities/workspace-secret-settings.entity.js';
import { SecretSettingsService } from './services/secret-settings.service.js';
import { SecretsController } from './controllers/secrets.controller.js';
import { SecretUseEntry } from './entities/secret-use.entity.js';
import { Secret } from './entities/secret.entity.js';
import { SecretRunsService } from './services/secret-runs.service.js';
import { SecretsService } from './services/secrets.service.js';

/**
 * Secrets (contracts/secrets.md): environment variables a workspace keeps for its runs, with
 * write-only values sealed at rest. Runs gain `secrets` (references, never values) through
 * RunContextParts; the runner fetches the values over /internal/runs/:runId/secrets.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Secret, SecretUseEntry, Run, WorkspaceSecretSettings]), WorkspacesModule, RunsModule, TasksModule, RunnersModule],
  // A server's run's values with its lease, and `secretsOnServers` (contracts/run-locations.md, "Secrets on a server").
  controllers: [SecretsController, SecretsInternalController, SecretsRemoteController, SecretSettingsController],
  providers: [SecretsService, SecretRunsService, SecretSettingsService],
  // The generated AGENTS.md names the secrets a person's runs, or a run, may get (AgentFilesModule).
  exports: [SecretsService, SecretRunsService],
})
export class SecretsModule {}
