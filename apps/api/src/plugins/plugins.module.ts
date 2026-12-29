import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { CloudModule } from '../cloud/cloud.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { PluginPolicyModule } from '../plugin-policy/plugin-policy.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccountsController, WorkspaceAccountsController } from './controllers/accounts.controller.js';
import { CardMediaController } from './controllers/card-media.controller.js';
import { ConnectFlowsController } from './controllers/connect-flows.controller.js';
import { FakeConnectController } from './controllers/fake-connect.controller.js';
import { PluginRequestsInboxController } from './controllers/plugin-requests-inbox.controller.js';
import { PluginsController } from './controllers/plugins.controller.js';
import { DiscoverController } from './controllers/discover.controller.js';
import { PluginAccountAccess } from './entities/plugin-account-access.entity.js';
import { PluginAsk } from './entities/plugin-ask.entity.js';
import { PluginAccount } from './entities/plugin-account.entity.js';
import { PluginCall } from './entities/plugin-call.entity.js';
import { PluginConnectFlow } from './entities/plugin-connect-flow.entity.js';
import { PluginRequestDone } from './entities/plugin-request-done.entity.js';
import { PluginRequest } from './entities/plugin-request.entity.js';
import { PluginReminder } from './entities/plugin-reminder.entity.js';
import { PluginRuleChange } from './entities/plugin-rule-change.entity.js';
import { CARD_MEDIA_FETCH_POLICY, DEFAULT_CARD_MEDIA_POLICY } from './lib/card-media.js';
import { CardMediaService } from './services/card-media.service.js';
import { AccountAboutsService } from './services/account-abouts.service.js';
import { AccountLinesService } from './services/account-lines.service.js';
import { AccountSharingService } from './services/account-sharing.service.js';
import { ConnectFlowsService } from './services/connect-flows.service.js';
import { ConnectService } from './services/connect.service.js';
import { OwnerTagsService } from './services/owner-tags.service.js';
import { PluginOwnerTag } from './entities/plugin-owner-tag.entity.js';
import { MailClientService } from './services/mail-client.service.js';
import { MailSettingsService } from './services/mail-settings.service.js';
import { PluginAccountsService } from './services/plugin-accounts.service.js';
import { PluginCallsService } from './services/plugin-calls.service.js';
import { PluginEventsService } from './services/plugin-events.service.js';
import { PluginRequestsService } from './services/plugin-requests.service.js';
import { PluginRuleToolsService } from './services/plugin-rule-tools.service.js';
import { PluginsHomeService } from './services/plugins-home.service.js';
import { PluginsListService } from './services/plugins-list.service.js';
import { DiscoverService } from './services/discover.service.js';
import { TeamPluginsService } from './services/team-plugins.service.js';
import { CatalogPolicySource } from './services/policy-source.service.js';
import { TeamPluginsController } from './controllers/team-plugins.controller.js';
import { TeamPlugin } from './entities/team-plugin.entity.js';

/**
 * Plugins (contracts/plugins.md): app accounts through Otterflo Cloud's connect service (or IMAP
 * mailboxes on Otterflo's own client), the umbrella list and catalog, connect flows, the agent
 * tools' calls with their write cards, and the connect service's events from the cloud module's
 * reader, and the Plugins activity's home (Lately, agents' asks, members' requests to an admin).
 * Databases (SourcesModule) and GitHub (GithubModule) keep their modules; their routes are under
 * /plugins too.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([PluginAccount, PluginAccountAccess, PluginConnectFlow, PluginCall, PluginOwnerTag, PluginAsk, PluginRequest, PluginRequestDone, PluginReminder, PluginRuleChange, Run, TeamPlugin]),
    CloudModule,
    WorkspacesModule,
    TasksModule,
    SpendModule,
    ApprovalsModule,
    RunsModule,
    PluginPolicyModule,
    AboutKindsModule,
    SharingModule,
    forwardRef(() => McpModule),
  ],
  controllers: [
    TeamPluginsController,
    PluginsController,
    DiscoverController,
    WorkspaceAccountsController,
    AccountsController,
    ConnectFlowsController,
    FakeConnectController,
    CardMediaController,
    PluginRequestsInboxController,
  ],
  providers: [
    ConnectService,
    OwnerTagsService,
    MailClientService,
    MailSettingsService,
    PluginAccountsService,
    AccountSharingService,
    ConnectFlowsService,
    PluginCallsService,
    PluginEventsService,
    PluginsListService,
    TeamPluginsService,
    PluginsHomeService,
    PluginRequestsService,
    DiscoverService,
    // The catalog's providers as workspace policy keys (contracts/plugins.md, "Workspace policy").
    CatalogPolicySource,
    // Images on write cards (lib/card-media.ts): the e2e tests point the fetcher at a local server.
    { provide: CARD_MEDIA_FETCH_POLICY, useValue: DEFAULT_CARD_MEDIA_POLICY },
    CardMediaService,
    // A message about a connected account (contracts/product-api.md, "What a message is about").
    AccountAboutsService,
    // Rules changed because someone asked for it in their chat (contracts/plugins.md, "Asked for in a chat"), and their lines in it.
    PluginRuleToolsService,
    AccountLinesService,
  ],
  exports: [PluginCallsService, PluginAccountsService, PluginRuleToolsService, ConnectService, MailClientService],
})
export class PluginsModule {}
