import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { SearchIndexModule } from '../search/search-index.module.js';
import { User } from '../users/entities/user.entity.js';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { MyFilesDesignRename } from './entities/my-files-design-rename.entity.js';
import { ProjectFolderMove } from './entities/project-folder-move.entity.js';
import { ProjectIndexRow } from './entities/project-index-row.entity.js';
import { ProjectsController } from './controllers/projects.controller.js';
import { ProjectsService } from './services/projects.service.js';
import { ChatFocusService } from './services/chat-focus.service.js';
import { ProjectsFolderMoveService } from './services/projects-folder-move.service.js';
import { FolderCaseRenameService } from './services/folder-case-rename.service.js';
import { FolderCaseRename } from './entities/folder-case-rename.entity.js';
import { FolderMovesService } from './services/folder-moves.service.js';
import { MyFilesDesignsService } from './services/my-files-designs.service.js';
import { TeamsModule } from '../teams/teams.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { TaskComment } from './entities/task-comment.entity.js';
import { TaskIndexRow } from './entities/task-index-row.entity.js';
import { TaskAboutsService } from './services/task-abouts.service.js';
import { TaskAccessService } from './services/task-access.service.js';
import { TaskChangeHooks } from './services/task-change-hooks.js';
import { TaskIndexCleanupService } from './services/task-index-cleanup.service.js';
import { TaskIndexConsumer } from './services/task-index.consumer.js';
import { TaskIndexService } from './services/task-index.service.js';
import { TaskDesignLinks } from './services/task-design-links.js';
import { TaskRemovals } from './services/task-removals.js';
import { TaskStorageService } from './services/task-storage.js';
import { TaskToolsFactory } from './services/task-tools.js';
import { TasksController } from './controllers/tasks.controller.js';
import { TasksService } from './services/tasks.service.js';
import { RunLocationsModule } from '../run-locations/run-locations.module.js';

/**
 * Projects and tasks: Markdown files in the workspace (project.md, tasks/*.md), an index of them
 * for boards (fed by storage change events on the consumer group `api-tasks`), comments, the
 * task tools of the MCP server, and the one-time move of projects made before the projects folder
 * into it (ProjectsFolderMoveService), which renames designs made before too, and the same rename
 * of designs in a person's own files, as them (MyFilesDesignsService); then the one-time rename of
 * `Tasks` and `Projects` folders to `Tasks` and `Projects` (FolderCaseRenameService).
 */
@Module({
  imports: [TypeOrmModule.forFeature([TaskIndexRow, ProjectIndexRow, ProjectFolderMove, FolderCaseRename, MyFilesDesignRename, TaskComment, User]), WorkspacesModule, TeamsModule, TokensModule, MyFilesModule, SearchIndexModule, RunLocationsModule, AboutKindsModule],
  controllers: [ProjectsController, TasksController],
  providers: [
    TaskStorageService,
    TaskAccessService,
    TaskIndexService,
    TaskIndexConsumer,
    TaskIndexCleanupService,
    ProjectsService,
    ProjectsFolderMoveService,
    FolderCaseRenameService,
    FolderMovesService,
    MyFilesDesignsService,
    TasksService,
    TaskToolsFactory,
    TaskChangeHooks,
    TaskRemovals,
    TaskDesignLinks,
    ChatFocusService,
    // A message about a task or a project (contracts/product-api.md, "What a message is about").
    TaskAboutsService,
  ],
  // TaskChangeHooks: the index's writes, for routines' task triggers (contracts/routines.md).
  // TaskAccessService, ProjectsService: the swarms module puts a lead's helper tasks in a team and project it names (contracts/agent-swarms.md).
  // TaskIndexService, TaskStorageService: icons and design links write task files and project.md and keep the index current (contracts/icons-and-design-links.md).
  // TaskRemovals: the runs module stops the runs going on a task whose file was deleted (contracts/agent-swarms.md, "Stopping").
  // ChatFocusService: a chat's focus, for chats, their runs' context and their agent files (contracts/product-api.md, "A chat's focus").
  exports: [TasksService, TaskToolsFactory, TaskChangeHooks, TaskAccessService, ProjectsService, TaskRemovals, TaskIndexService, TaskStorageService, TaskDesignLinks, ChatFocusService],
})
export class TasksModule {}
