import { Module } from '@nestjs/common';
import { ActivityModule } from './activity/activity.module.js';
import { AgentConnectionsModule } from './agent-connections/agent-connections.module.js';
import { AgentFilesModule } from './agent-files/agent-files.module.js';
import { AgentSettingsModule } from './agent-settings/agent-settings.module.js';
import { DesignLinksModule } from './design-links/design-links.module.js';
import { ItemIconsModule } from './item-icons/item-icons.module.js';
import { ApiKeysModule } from './api-keys/api-keys.module.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { RoutinesModule } from './routines/routines.module.js';
import { AuthModule, AuthProvidersModule, AuthRoutesModule } from './auth/auth.module.js';
import { ChatsModule } from './chats/chats.module.js';
import { CloudModule } from './cloud/cloud.module.js';
import { CommentsModule } from './comments/comments.module.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EncryptionModule } from './encryption/encryption.module.js';
import { DesignModule } from './design/design.module.js';
import { DesignReviewModule } from './design-review/design-review.module.js';
import { DesignDataModule } from './design-data/design-data.module.js';
import { DesignExportModule } from './design-export/design-export.module.js';
import { DesktopModule } from './desktop/desktop.module.js';
import { ErrorReportsModule } from './error-reports/error-reports.module.js';
import { FeedbackModule } from './feedback/feedback.module.js';
import { FileReviewsModule } from './file-reviews/file-reviews.module.js';
import { FilesHomeModule } from './files-home/files-home.module.js';
import { PersonSharesModule } from './person-shares/person-shares.module.js';
import { FixesModule } from './fixes/fixes.module.js';
import { GithubModule } from './github/github.module.js';
import { GitChangesModule } from './git-changes/git-changes.module.js';
import { GithubAccountsModule } from './github-accounts/github-accounts.module.js';
import { PullRequestsModule } from './pull-requests/pull-requests.module.js';
import { HealthModule } from './health/health.module.js';
import { HistoryModule } from './history/history.module.js';
import { InboxModule } from './inbox/inbox.module.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { LookupsModule } from './lookups/lookups.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { McpServersModule } from './mcp-servers/mcp-servers.module.js';
import { OnboardingModule } from './onboarding/onboarding.module.js';
import { PluginPolicyModule } from './plugin-policy/plugin-policy.module.js';
import { PluginsModule } from './plugins/plugins.module.js';
import { RetentionModule } from './retention/retention.module.js';
import { MembersModule } from './members/members.module.js';
import { MyFilesModule } from './my-files/my-files.module.js';
import { ModelProvidersModule } from './model-providers/model-providers.module.js';
import { RedisModule } from './redis/redis.module.js';
import { MacRunsModule } from './mac-runs/mac-runs.module.js';
import { InstructionsModule } from './instructions/instructions.module.js';
import { MemoryModule } from './memory/memory.module.js';
import { SkillsModule } from './skills/skills.module.js';
import { MachinesModule } from './machines/machines.module.js';
import { RunLocationsModule } from './run-locations/run-locations.module.js';
import { RunMovesModule } from './run-locations/moves/run-moves.module.js';
import { RunnerCodesModule } from './runner-codes/runner-codes.module.js';
import { SandboxTimeModule } from './sandbox-time/sandbox-time.module.js';
import { SeatsModule } from './seats/seats.module.js';
import { BillingModule } from './billing/billing.module.js';
import { RunnersModule } from './runners/runners.module.js';
import { RunsModule } from './runs/runs.module.js';
import { SwarmsModule } from './swarms/swarms.module.js';
import { DecisionCardsModule } from './decision-cards/decision-cards.module.js';
import { InFlightModule } from './in-flight/in-flight.module.js';
import { SearchModule } from './search/search.module.js';
import { SearchAnswersModule } from './search-answers/search-answers.module.js';
import { DictationModule } from './dictation/dictation.module.js';
import { SecretsModule } from './secrets/secrets.module.js';
import { SharingModule } from './sharing/sharing.module.js';
import { SidePanelModule } from './side-panel/side-panel.module.js';
import { ScoreboardModule } from './scoreboard/scoreboard.module.js';
import { SignupsModule } from './signups/signups.module.js';
import { SourcesModule } from './sources/sources.module.js';
import { SpendRequestsModule } from './spend/spend-requests.module.js';
import { SpendModule } from './spend/spend.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SuspensionsModule } from './suspensions/suspensions.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { TeamsModule } from './teams/teams.module.js';
import { TokensModule } from './tokens/tokens.module.js';
import { ToolRulesModule } from './tool-rules/tool-rules.module.js';
import { UsersModule } from './users/users.module.js';
import { WorkspaceAddressesModule } from './workspace-addresses/workspace-addresses.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';
import { WorkspaceMapModule } from './workspace-map/workspace-map.module.js';

/**
 * The product API: Better Auth at /api/auth, REST at /v1, the MCP server at /mcp, the JWK Set
 * at /.well-known/jwks.json, OpenAPI at /docs, and /health.
 */
@Module({
  imports: [
    AppConfigModule,
    EncryptionModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    AuthModule,
    AuthRoutesModule,
    AuthProvidersModule,
    // The desktop app's sign-in through the browser, and its bearer sessions (contracts/desktop.md).
    DesktopModule,
    UsersModule,
    WorkspacesModule,
    // Workspace addresses: checking and resolving slugs, and asking to join (contracts/product-api.md).
    WorkspaceAddressesModule,
    // Members: their list, role changes and removal (which stops their runs).
    MembersModule,
    MyFilesModule,
    InvitationsModule,
    TeamsModule,
    TokensModule,
    FileReviewsModule,
    // Files Home: Jump back in and Since you were here, and each person's visits (contracts/product-api.md, "Files Home").
    FilesHomeModule,
    // Everything that changed, page by page (contracts/product-api.md, "History").
    HistoryModule,
    // Each person's UI settings and favorites in a workspace: the side panel (contracts/side-panel.md).
    SidePanelModule,
    // Sharing a private item with people (contracts/person-shares.md).
    PersonSharesModule,
    // Chats, and who they are shared with (contracts/chat-sharing.md).
    SharingModule,
    ChatsModule,
    // Comments on files and designs, and agent mentions that start chat runs (contracts/design.md).
    CommentsModule,
    // Designs: making one, the activity stream, and the MCP design tools (contracts/design.md).
    DesignModule,
    // A design request's checks before it is approved (contracts/design.md, "Design requests").
    DesignReviewModule,
    // Live data in designs: the data endpoint and the binding tools (contracts/design.md, "Live data").
    DesignDataModule,
    // Design screenshots and exports, through the renderer (contracts/design.md, "Screenshots and export").
    DesignExportModule,
    // Fix with agent: the built-in agent repairs a file that reads as broken (contracts/agent-runs.md).
    FixesModule,
    ApiKeysModule,
    McpModule,
    // Built-in lookups: tools from the public web and data sources, their switches and cap (contracts/lookups.md).
    LookupsModule,
    // Search across files, tasks and chats, and its index (contracts/search.md).
    SearchModule,
    SearchAnswersModule,
    // The composer's microphone: recordings transcribed on the server (contracts/product-api.md, "Dictation").
    DictationModule,
    // The workspace map (contracts/workspace-map.md).
    WorkspaceMapModule,
    ActivityModule,
    TasksModule,
    ItemIconsModule,
    DesignLinksModule,
    // Agent runs: runs and their events, approvals, tool rules, model providers, agent settings.
    RunsModule,
    // Runs that start runs: a lead's helpers, supervised from the database (contracts/agent-swarms.md).
    SwarmsModule,
    // Decision cards and In flight (contracts/agent-swarms.md, "Asking the person", "In flight").
    DecisionCardsModule,
    InFlightModule,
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
    // Remote runners on customers' own machines, dialing out with a token (contracts/remote-runners.md).
    RunnersModule,
    // A person's own Mac: Finish in Otterflo cloud for its waiting runs (contracts/remote-runners.md, "A person's Mac").
    MacRunsModule,
    // Run locations: run orders, placing, moves, runner sign-in codes and sandbox time (contracts/run-locations.md).
    RunLocationsModule,
    RunMovesModule,
    RunnerCodesModule,
    SandboxTimeModule,
    // Billing (contracts/plans-and-billing.md): editors for seats, hosted Settings › Billing, plans and features.
    SeatsModule,
    BillingModule,
    // A person's cloud machine: Claude Code on their own Claude plan, its sign-in and its relay (contracts/agent-runs.md).
    MachinesModule,
    // Agent instructions: the workspace's, each team's and each person's own, and requests to change them (contracts/agents-anywhere.md).
    InstructionsModule,
    MemoryModule,
    // Skills (contracts/skills.md).
    SkillsModule,
    // Routines: runs that start on a schedule, a change or a webhook (contracts/routines.md).
    RoutinesModule,
    // GitHub: repos mounted in the tree, task runs' branches and pull requests, webhooks (contracts/github.md).
    GithubModule,
    // Git parity, steps 2 to 4: a turn's changes and Undo (contracts/git-changes.md), people's own GitHub accounts
    // (contracts/github-accounts.md), and pull requests reviewed and merged in Otterflo (contracts/pull-request-review.md).
    GitChangesModule,
    GithubAccountsModule,
    PullRequestsModule,
    // Secrets: environment variables runs get in their sandboxes, values write-only (contracts/secrets.md).
    SecretsModule,
    // The generated AGENTS.md and CLAUDE.md, their notifier and the app's event stream (contracts/agents-anywhere.md).
    AgentFilesModule,
    // Agents signing in to the MCP server with OAuth: discovery, consent, Connected agents (contracts/agents-anywhere.md).
    AgentConnectionsModule,
    // Otterflo Cloud: the server's link, its events reader and the storage service's credentials (contracts/cloud-services.md).
    CloudModule,
    // Plugins: app accounts through Otterflo Cloud's connect service or Otterflo's own IMAP client, the agent tools (contracts/plugins.md).
    PluginsModule,
    PluginPolicyModule,
    // Custom plugins: MCP servers a workspace adds by URL (contracts/plugins.md, "Custom plugins").
    McpServersModule,
    // Onboarding: the company lookup, the workspace it sets up, domain join (contracts/onboarding.md).
    OnboardingModule,
    // The daily retention sweep: ended sessions after 90 days, lookups' email and IP after 30 (contracts/product-api.md).
    RetentionModule,
    // Who may sign up: the list server admins keep for SIGNUP_MODE=invite (contracts/product-api.md, "Sign-ups").
    SignupsModule,
    // The alpha's support path: the Help menu's feedback (hosted) and the server admins' scoreboard.
    FeedbackModule,
    ScoreboardModule,
    // Opt-in error tracking with PostHog, off unless POSTHOG_PROJECT_TOKEN is set (contracts/product-api.md, "Error tracking").
    ErrorReportsModule,
    // The kill switch for one workspace: server admins suspend and resume it (contracts/product-api.md, "Suspended workspaces").
    SuspensionsModule,
    // /health (alive) and /ready (the database, its migrations, Better Auth, Redis and storage).
    HealthModule,
  ],
})
export class AppModule {}
