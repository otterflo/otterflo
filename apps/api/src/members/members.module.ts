import { Module } from '@nestjs/common';
import { RunsModule } from '../runs/runs.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { MembersController } from './controllers/members.controller.js';
import { MembersService } from './services/members.service.js';

/**
 * A workspace's members: the list, role changes and removal. Removal stops the person's runs
 * (RunsModule), and RunsModule imports WorkspacesModule, so this sits on top of both.
 */
@Module({
  imports: [WorkspacesModule, RunsModule, MyFilesModule],
  controllers: [MembersController],
  providers: [MembersService],
})
export class MembersModule {}
