import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PluginsModule } from '../plugins/plugins.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { McpServersController, McpSignInsController, WorkspaceMcpServersController } from './controllers/mcp-servers.controller.js';
import { McpServer } from './entities/mcp-server.entity.js';
import { McpServerAccess } from './entities/mcp-server-access.entity.js';
import { McpServerConnection } from './entities/mcp-server-connection.entity.js';
import { McpServerSignIn } from './entities/mcp-server-sign-in.entity.js';
import { McpServerTool } from './entities/mcp-server-tool.entity.js';
import { PluginPolicyModule } from '../plugin-policy/plugin-policy.module.js';
import { PluginPolicyService } from '../plugin-policy/services/plugin-policy.service.js';
import { MCP_POLICY_GATE } from './lib/policy-gate.js';
import { McpConnectionsService } from './services/mcp-connections.service.js';
import { McpPluginSourceService } from './services/mcp-plugin-source.service.js';
import { McpPolicySource } from './services/mcp-policy-source.service.js';
import { McpRefreshService } from './services/mcp-refresh.service.js';
import { McpServersService } from './services/mcp-servers.service.js';
import { McpToolsService } from './services/mcp-tools.service.js';

/**
 * Custom plugins (contracts: custom plugins): remote MCP servers a workspace adds by their
 * address, their sign-ins (OAuth per MCP's authorization spec, or a key), their tools with reviews
 * of new, changed and suspicious ones, and their place in the agent tools (McpPluginSourceService,
 * registered on the plugins module's PluginCallsService). The workspace's plugin policy reaches it
 * through MCP_POLICY_GATE (PluginPolicyService), and McpPolicySource puts custom plugins on the policy page.
 */
@Module({
  imports: [TypeOrmModule.forFeature([McpServer, McpServerAccess, McpServerConnection, McpServerTool, McpServerSignIn]), PluginsModule, PluginPolicyModule, WorkspacesModule],
  // The sign-in routes first: `v1/mcp-servers/oauth/callback` before `v1/mcp-servers/:serverId`.
  controllers: [McpSignInsController, WorkspaceMcpServersController, McpServersController],
  providers: [
    // The workspace's plugin policy answers custom plugins' keys (`mcp:<serverId>`).
    { provide: MCP_POLICY_GATE, useExisting: PluginPolicyService },
    McpToolsService,
    McpConnectionsService,
    McpServersService,
    McpPluginSourceService,
    McpRefreshService,
    McpPolicySource,
  ],
  exports: [McpServersService, McpConnectionsService, MCP_POLICY_GATE],
})
export class McpServersModule {}
