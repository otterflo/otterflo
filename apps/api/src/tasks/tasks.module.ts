import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../auth/entities/user.entity.js';
import { ProjectIndexRow } from '../projects/entities/project-index-row.entity.js';
import { ProjectsController } from '../projects/projects.controller.js';
import { ProjectsService } from '../projects/projects.service.js';
import { TeamsModule } from '../teams/teams.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { TaskComment } from './entities/task-comment.entity.js';
import { TaskIndexRow } from './entities/task-index-row.entity.js';
import { TaskAccessService } from './task-access.service.js';
import { TaskIndexConsumer } from './task-index.consumer.js';
import { TaskIndexService } from './task-index.service.js';
import { TaskStorageService } from './task-storage.js';
import { TaskToolsFactory } from './task-tools.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

/**
 * Projects and tasks: Markdown files in the workspace (project.md, tasks/*.md), an index of them
 * for boards (fed by storage change events on the consumer group `api-tasks`), comments, and
 * the task tools of the MCP server.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TaskIndexRow, ProjectIndexRow, TaskComment, User]), WorkspacesModule, TeamsModule, TokensModule],
  controllers: [ProjectsController, TasksController],
  providers: [
    TaskStorageService,
    TaskAccessService,
    TaskIndexService,
    TaskIndexConsumer,
    ProjectsService,
    TasksService,
    TaskToolsFactory,
  ],
  exports: [TasksService, TaskToolsFactory],
})
export class TasksModule {}
