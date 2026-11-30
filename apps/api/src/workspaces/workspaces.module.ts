import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Invitation } from './entities/invitation.entity.js';
import { Member } from '../members/entities/member.entity.js';
import { Workspace } from './entities/workspace.entity.js';
import { WorkspaceSlug } from './entities/workspace-slug.entity.js';
import { WorkspaceSuspension } from './entities/workspace-suspension.entity.js';
import { OperatorListsService } from './services/operator-lists.service.js';
import { SuspensionGate } from './services/suspension-gate.service.js';
import { WorkspaceAccessService } from './services/workspace-access.service.js';
import { WorkspacesController } from './controllers/workspaces.controller.js';
import { WorkspacesService } from './services/workspaces.service.js';
import { SuspendedWritesInterceptor } from './interceptors/suspended-writes.interceptor.js';

@Module({
  imports: [TypeOrmModule.forFeature([Workspace, WorkspaceSlug, Member, Invitation, WorkspaceSuspension])],
  controllers: [WorkspacesController],
  // OperatorListsService: MACHINES_WORKSPACES and SANDBOX_EGRESS_WORKSPACES, for the machines and runs modules.
  // SuspensionGate: whether a workspace is suspended, for every place that refuses while it is.
  // SuspendedWritesInterceptor: every request's WriteContext, so a change to a suspended workspace is refused.
  providers: [WorkspaceAccessService, WorkspacesService, OperatorListsService, SuspensionGate, { provide: APP_INTERCEPTOR, useClass: SuspendedWritesInterceptor }],
  exports: [WorkspaceAccessService, WorkspacesService, OperatorListsService, SuspensionGate],
})
export class WorkspacesModule {}
