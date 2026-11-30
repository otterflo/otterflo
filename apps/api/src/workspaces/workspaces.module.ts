import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Invitation } from './entities/invitation.entity.js';
import { Member } from '../members/entities/member.entity.js';
import { Workspace } from './entities/workspace.entity.js';
import { WorkspaceSlug } from './entities/workspace-slug.entity.js';
import { OperatorListsService } from './services/operator-lists.service.js';
import { WorkspaceAccessService } from './services/workspace-access.service.js';
import { WorkspacesController } from './controllers/workspaces.controller.js';
import { WorkspacesService } from './services/workspaces.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Workspace, WorkspaceSlug, Member, Invitation])],
  controllers: [WorkspacesController],
  // OperatorListsService: MACHINES_WORKSPACES and SANDBOX_EGRESS_WORKSPACES, for the machines and runs modules.
  providers: [WorkspaceAccessService, WorkspacesService, OperatorListsService],
  exports: [WorkspaceAccessService, WorkspacesService, OperatorListsService],
})
export class WorkspacesModule {}
