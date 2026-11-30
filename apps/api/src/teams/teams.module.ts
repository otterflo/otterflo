import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { TeamMember } from './entities/team-member.entity.js';
import { Team } from './entities/team.entity.js';
import { TeamsController } from './controllers/teams.controller.js';
import { TeamsService } from './services/teams.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Team, TeamMember]), WorkspacesModule],
  controllers: [TeamsController],
  providers: [TeamsService],
  exports: [TeamsService],
})
export class TeamsModule {}
