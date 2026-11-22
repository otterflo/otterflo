import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Invitation } from './entities/invitation.entity.js';
import { Member } from './entities/member.entity.js';
import { Workspace } from './entities/workspace.entity.js';
import { WorkspaceAccessService } from './workspace-access.service.js';
import { WorkspacesController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Workspace, Member, Invitation])],
  controllers: [WorkspacesController],
  providers: [WorkspaceAccessService, WorkspacesService],
  exports: [WorkspaceAccessService, WorkspacesService],
})
export class WorkspacesModule {}
