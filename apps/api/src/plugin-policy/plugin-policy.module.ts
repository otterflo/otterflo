import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PluginPolicyController } from './controllers/plugin-policy.controller.js';
import { PluginPolicy } from './entities/plugin-policy.entity.js';
import { WorkspacePluginSettings } from './entities/workspace-plugin-settings.entity.js';
import { PluginPolicyService } from './services/plugin-policy.service.js';

/**
 * Workspace plugin policy (contracts/plugins.md, "Workspace policy"): any plugin or only approved
 * ones, which apps teams can use, and tools' locks and floors. Key-agnostic: the plugins module
 * registers the catalog's providers as a key source, the custom servers' module its `mcp:` keys.
 */
@Module({
  imports: [TypeOrmModule.forFeature([WorkspacePluginSettings, PluginPolicy]), WorkspacesModule],
  controllers: [PluginPolicyController],
  providers: [PluginPolicyService],
  exports: [PluginPolicyService],
})
export class PluginPolicyModule {}
