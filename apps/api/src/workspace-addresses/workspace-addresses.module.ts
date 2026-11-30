import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailModule } from '../mail/mail.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { JoinRequestsController } from './controllers/join-requests.controller.js';
import { WorkspaceAddressesController } from './controllers/workspace-addresses.controller.js';
import { WorkspaceJoinRequest } from './entities/workspace-join-request.entity.js';
import { AddressRateLimitService } from './services/address-rate-limit.service.js';
import { JoinRequestsService } from './services/join-requests.service.js';
import { WorkspaceAddressesService } from './services/workspace-addresses.service.js';

/**
 * Workspace addresses (contracts/product-api.md, "Workspace addresses"): checking and resolving
 * slugs, and asking to join a workspace found by one ("Asking to join"). The slugs themselves, and
 * their history, are the workspaces module's. The Inbox's `join_request` list is in InboxModule.
 */
@Module({
  imports: [TypeOrmModule.forFeature([WorkspaceJoinRequest]), WorkspacesModule, MailModule],
  controllers: [WorkspaceAddressesController, JoinRequestsController],
  providers: [AddressRateLimitService, WorkspaceAddressesService, JoinRequestsService],
  exports: [JoinRequestsService],
})
export class WorkspaceAddressesModule {}
