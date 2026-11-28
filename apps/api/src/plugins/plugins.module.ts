import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccountsController, WorkspaceAccountsController } from './controllers/accounts.controller.js';
import { CardMediaController } from './controllers/card-media.controller.js';
import { ConnectFlowsController } from './controllers/connect-flows.controller.js';
import { FakePrimaryApiController } from './controllers/fake-primaryapi.controller.js';
import { OAuthForwarderController } from './controllers/oauth-forwarder.controller.js';
import { PluginsController } from './controllers/plugins.controller.js';
import { PrimaryApiEventsController } from './controllers/primaryapi-events.controller.js';
import { PluginAccountAccess } from './entities/plugin-account-access.entity.js';
import { PluginAccount } from './entities/plugin-account.entity.js';
import { PluginCall } from './entities/plugin-call.entity.js';
import { PluginConnectFlow } from './entities/plugin-connect-flow.entity.js';
import { PrimaryApiLink } from './entities/primaryapi-link.entity.js';
import { CARD_MEDIA_FETCH_POLICY, DEFAULT_CARD_MEDIA_POLICY } from './lib/card-media.js';
import { CardMediaService } from './services/card-media.service.js';
import { ConnectFlowsService } from './services/connect-flows.service.js';
import { MailClientService } from './services/mail-client.service.js';
import { PluginAccountsService } from './services/plugin-accounts.service.js';
import { PluginCallsService } from './services/plugin-calls.service.js';
import { PluginEventsService } from './services/plugin-events.service.js';
import { PluginsListService } from './services/plugins-list.service.js';
import { PrimaryApiService } from './services/primaryapi.service.js';

/**
 * Plugins (contracts/plugins.md): app accounts through PrimaryAPI (or IMAP mailboxes on Otterflo's
 * own client), the umbrella list and catalog, the PrimaryAPI link, connect flows, the agent tools'
 * calls with their write cards and spend, and PrimaryAPI's events. Databases (SourcesModule) and
 * GitHub (GithubModule) keep their modules; their routes are under /plugins too.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([PluginAccount, PluginAccountAccess, PluginConnectFlow, PluginCall, PrimaryApiLink, Run]),
    WorkspacesModule,
    TasksModule,
    SpendModule,
    ApprovalsModule,
    RunsModule,
    forwardRef(() => McpModule),
  ],
  controllers: [
    PluginsController,
    WorkspaceAccountsController,
    AccountsController,
    ConnectFlowsController,
    PrimaryApiEventsController,
    OAuthForwarderController,
    FakePrimaryApiController,
    CardMediaController,
  ],
  providers: [
    PrimaryApiService,
    MailClientService,
    PluginAccountsService,
    ConnectFlowsService,
    PluginCallsService,
    PluginEventsService,
    PluginsListService,
    // Images on write cards (lib/card-media.ts): the e2e tests point the fetcher at a local server.
    { provide: CARD_MEDIA_FETCH_POLICY, useValue: DEFAULT_CARD_MEDIA_POLICY },
    CardMediaService,
  ],
  exports: [PluginCallsService, PluginAccountsService, PrimaryApiService, MailClientService],
})
export class PluginsModule {}
