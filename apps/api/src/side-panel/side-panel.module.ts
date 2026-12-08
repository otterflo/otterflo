import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { RoutineFoldersService } from '../routines/services/routine-folders.service.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { FavoritesController } from './controllers/favorites.controller.js';
import { UiSettingsController } from './controllers/ui-settings.controller.js';
import { Favorite } from './entities/favorite.entity.js';
import { UiSettingsRow } from './entities/ui-settings.entity.js';
import { FavoritesService } from './services/favorites.service.js';
import { UiSettingsService } from './services/ui-settings.service.js';

/**
 * The side panel's server half (contracts/side-panel.md): each person's UI settings in a workspace
 * (section order and collapse, the file + chat layout) and their favorites. RoutineFoldersService
 * (stateless) is provided here too, for who may read a routine.
 */
@Module({
  imports: [TypeOrmModule.forFeature([UiSettingsRow, Favorite]), WorkspacesModule, TokensModule, MyFilesModule],
  controllers: [UiSettingsController, FavoritesController],
  providers: [UiSettingsService, FavoritesService, RoutineFoldersService],
})
export class SidePanelModule {}
