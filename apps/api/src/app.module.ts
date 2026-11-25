import { Module } from '@nestjs/common';
import { ActivityModule } from './activity/activity.module.js';
import { AgentSettingsModule } from './agent-settings/agent-settings.module.js';
import { ApiKeysModule } from './api-keys/api-keys.module.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { AutomationsModule } from './automations/automations.module.js';
import { AuthModule, AuthProvidersModule, AuthRoutesModule } from './auth/auth.module.js';
import { ChatsModule } from './chats/chats.module.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { FileReviewsModule } from './file-reviews/file-reviews.module.js';
import { HealthModule } from './health/health.module.js';
import { InboxModule } from './inbox/inbox.module.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { OnboardingModule } from './onboarding/onboarding.module.js';
import { MembersModule } from './members/members.module.js';
import { ModelProvidersModule } from './model-providers/model-providers.module.js';
import { RedisModule } from './redis/redis.module.js';
import { RunnersModule } from './runners/runners.module.js';
import { RunsModule } from './runs/runs.module.js';
import { SearchModule } from './search/search.module.js';
import { SharingModule } from './sharing/sharing.module.js';
import { SourcesModule } from './sources/sources.module.js';
import { SpendRequestsModule } from './spend/spend-requests.module.js';
import { SpendModule } from './spend/spend.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { TeamsModule } from './teams/teams.module.js';
import { TokensModule } from './tokens/tokens.module.js';
import { ToolRulesModule } from './tool-rules/tool-rules.module.js';
import { UsersModule } from './users/users.module.js';
import { WorkspaceAddressesModule } from './workspace-addresses/workspace-addresses.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';

/**
 * The product API: Better Auth at /api/auth, REST at /v1, the MCP server at /mcp, the JWK Set
 * at /.well-known/jwks.json, OpenAPI at /docs, and /health.
 */
@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    AuthModule,
    AuthRoutesModule,
    AuthProvidersModule,
    UsersModule,
    WorkspacesModule,
    // Workspace addresses: checking and resolving slugs, and asking to join (contracts/product-api.md).
    WorkspaceAddressesModule,
    // Members: their list, role changes and removal (which stops their runs).
    MembersModule,
    InvitationsModule,
    TeamsModule,
    TokensModule,
    FileReviewsModule,
    // Chats, and who they are shared with (contracts/chat-sharing.md).
    SharingModule,
    ChatsModule,
    ApiKeysModule,
    McpModule,
    // Search across files, tasks and chats, and its index (contracts/search.md).
    SearchModule,
    ActivityModule,
    TasksModule,
    // Agent runs: runs and their events, approvals, tool rules, model providers, agent settings.
    RunsModule,
    ApprovalsModule,
    // The Inbox's reviews and each person's "done" state.
    InboxModule,
    ToolRulesModule,
    ModelProvidersModule,
    AgentSettingsModule,
    // Monthly budgets, the spend ledger, model prices and usage (contracts/spend.md).
    SpendModule,
    // Asking to go over a budget: Allow this run and Raise the budget (contracts/spend.md).
    SpendRequestsModule,
    // Data sources: read-only databases with column rules per audience (contracts/data-sources.md).
    SourcesModule,
    // Remote runners on customers' own machines, dialling out with a token (contracts/remote-runners.md).
    RunnersModule,
    // Automations: runs that start on a schedule, a change or a webhook (contracts/automations.md).
    AutomationsModule,
    // Onboarding: the company lookup, the workspace it sets up, domain join (contracts/onboarding.md).
    OnboardingModule,
    HealthModule,
  ],
})
export class AppModule {}
