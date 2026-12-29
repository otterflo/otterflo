import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SourcesModule } from '../sources/sources.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { User } from '../users/entities/user.entity.js';
import { Workspace } from '../workspaces/entities/workspace.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { OnboardingController } from './controllers/onboarding.controller.js';
import { WorkspaceOnboardingController } from './controllers/workspace-onboarding.controller.js';
import { CompanyProfile } from './entities/company-profile.entity.js';
import { DomainJoinRecord } from './entities/domain-join-record.entity.js';
import { OnboardingLookup } from './entities/onboarding-lookup.entity.js';
import { WorkspaceBranding } from './entities/workspace-branding.entity.js';
import { WorkspaceDomainJoin } from './entities/workspace-domain-join.entity.js';
import { WorkspaceJoinBlock } from './entities/workspace-join-block.entity.js';
import { WorkspaceOnboarding } from './entities/workspace-onboarding.entity.js';
import { ENRICHMENT_PROVIDER, LOOKUP_FETCH_POLICY } from './lib/enrichment.js';
import { DEFAULT_FETCH_POLICY } from './lib/safe-fetch.js';
import { CompanyChangesService } from './services/company-changes.service.js';
import { CompanyLookupService } from './services/company-lookup.service.js';
import { CompanySetupService } from './services/company-setup.service.js';
import { DomainJoinService } from './services/domain-join.service.js';
import { LookupRateLimitService } from './services/lookup-rate-limit.service.js';
import { OnboardingFilesService } from './services/onboarding-files.service.js';
import { OnboardingStepsService } from './services/onboarding-steps.service.js';
import { OnboardingViewerService } from './services/onboarding-viewer.service.js';
import { OnboardingService } from './services/onboarding.service.js';
import { PendingChangesService } from './services/pending-changes.service.js';

/**
 * Onboarding (contracts/onboarding.md): the company lookup, confirming and changing the company (the
 * workspace, its files and avatar), suggested teams, colleagues and domain join, the tools step's
 * database and uploads, the company knowledge run and the first result.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      OnboardingLookup,
      CompanyProfile,
      WorkspaceOnboarding,
      WorkspaceBranding,
      WorkspaceDomainJoin,
      DomainJoinRecord,
      WorkspaceJoinBlock,
      User,
      Workspace,
    ]),
    WorkspacesModule,
    TeamsModule,
    TokensModule,
    StorageModule,
    RunsModule,
    ChatsModule,
    AgentSettingsModule,
    ModelProvidersModule,
    SourcesModule,
  ],
  controllers: [OnboardingController, WorkspaceOnboardingController],
  providers: [
    // The fetcher's rules (lib/safe-fetch.ts). The e2e tests point it at a local server.
    { provide: LOOKUP_FETCH_POLICY, useValue: DEFAULT_FETCH_POLICY },
    // No enrichment provider by default, and none in self-hosted installs (lib/enrichment.ts).
    { provide: ENRICHMENT_PROVIDER, useFactory: () => null },
    LookupRateLimitService,
    OnboardingViewerService,
    CompanyLookupService,
    OnboardingFilesService,
    PendingChangesService,
    DomainJoinService,
    OnboardingService,
    CompanySetupService,
    CompanyChangesService,
    OnboardingStepsService,
  ],
})
export class OnboardingModule {}
