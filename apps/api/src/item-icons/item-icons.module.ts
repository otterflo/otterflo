import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DesignModule } from '../design/design.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ItemIconsController } from './controllers/item-icons.controller.js';
import { ItemIconUpload } from './entities/item-icon-upload.entity.js';
import { ItemIcon } from './entities/item-icon.entity.js';
import { ItemIconsService } from './services/item-icons.service.js';

/**
 * Icons for anything (contracts/icons-and-design-links.md, "Item icons"): setting an item's icon
 * where it belongs, the workspace's uploaded icon images (kept here, never as files), and the list
 * clients draw from. ItemRefsConsumer (design-links module) keeps item_icons following its nodes.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ItemIcon, ItemIconUpload]), WorkspacesModule, TokensModule, TeamsModule, TasksModule, DesignModule],
  controllers: [ItemIconsController],
  providers: [ItemIconsService],
  exports: [ItemIconsService],
})
export class ItemIconsModule {}
