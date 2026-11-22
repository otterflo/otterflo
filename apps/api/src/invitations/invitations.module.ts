import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Team } from '../teams/entities/team.entity.js';
import { Invitation } from '../workspaces/entities/invitation.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { InvitationsController } from './controllers/invitations.controller.js';
import { InvitationsService } from './services/invitations.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Invitation, Team]), WorkspacesModule],
  controllers: [InvitationsController],
  providers: [InvitationsService],
})
export class InvitationsModule {}
