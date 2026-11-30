import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { MailModule } from '../mail/mail.module.js';
import { Team } from '../teams/entities/team.entity.js';
import { Invitation } from '../workspaces/entities/invitation.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { InvitationPreviewController } from './controllers/invitation-preview.controller.js';
import { InvitationsController } from './controllers/invitations.controller.js';
import { InvitationPreviewService } from './services/invitation-preview.service.js';
import { InvitationsService } from './services/invitations.service.js';
import { PreviewRateLimitService } from './services/preview-rate-limit.service.js';

/** Invitations to a workspace: managing them (owners and admins), and the public preview of an invite link. */
@Module({
  imports: [TypeOrmModule.forFeature([Invitation, Team]), WorkspacesModule, AgentSettingsModule, MailModule],
  controllers: [InvitationsController, InvitationPreviewController],
  providers: [InvitationsService, InvitationPreviewService, PreviewRateLimitService],
})
export class InvitationsModule {}
