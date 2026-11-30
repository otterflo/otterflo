import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { AgentFilesModule } from '../agent-files/agent-files.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AgentClientsController } from './controllers/agent-clients.controller.js';
import { AgentConnectionsController } from './controllers/agent-connections.controller.js';
import { AgentConsentController } from './controllers/agent-consent.controller.js';
import { OAuthMetadataController } from './controllers/oauth-metadata.controller.js';
import { AgentClient } from './entities/agent-client.entity.js';
import { AgentConnection } from './entities/agent-connection.entity.js';
import { Jwks } from './entities/jwks.entity.js';
import { OAuthAccessToken } from './entities/oauth-access-token.entity.js';
import { OAuthClientAssertion } from './entities/oauth-client-assertion.entity.js';
import { OAuthClientResource } from './entities/oauth-client-resource.entity.js';
import { OAuthClient } from './entities/oauth-client.entity.js';
import { OAuthConsent } from './entities/oauth-consent.entity.js';
import { OAuthRefreshToken } from './entities/oauth-refresh-token.entity.js';
import { OAuthResource } from './entities/oauth-resource.entity.js';
import { AgentClientsService } from './services/agent-clients.service.js';
import { AgentConnectionsService } from './services/agent-connections.service.js';
import { OAuthCleanupService } from './services/oauth-cleanup.service.js';
import { OAuthResourcesService } from './services/oauth-resources.service.js';

/**
 * Agents signing in to the MCP server with OAuth (contracts/agents-anywhere.md, "Signing agents
 * in"): Better Auth's OAuth server tables (its plugins are in auth.options.ts, from
 * lib/oauth-options.ts), the discovery documents, the consent page's routes, Connected agents,
 * the Otterflo app's clients, the workspaces' resource rows and the daily cleanup.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AgentClient,
      AgentConnection,
      Jwks,
      OAuthAccessToken,
      OAuthClient,
      OAuthClientAssertion,
      OAuthClientResource,
      OAuthConsent,
      OAuthRefreshToken,
      OAuthResource,
    ]),
    WorkspacesModule,
    AgentSettingsModule,
    // MeEventsHub: a connection made or revoked reaches the person's Otterflo app.
    AgentFilesModule,
  ],
  controllers: [OAuthMetadataController, AgentConsentController, AgentConnectionsController, AgentClientsController],
  providers: [AgentConnectionsService, AgentClientsService, OAuthResourcesService, OAuthCleanupService],
})
export class AgentConnectionsModule {}
