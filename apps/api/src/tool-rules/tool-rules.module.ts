import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ToolRule } from './entities/tool-rule.entity.js';
import { ToolRulesController } from './controllers/tool-rules.controller.js';
import { ToolRulesService } from './services/tool-rules.service.js';

/** Allowed / Ask / Off rules for the tools agents use. */
@Module({
  imports: [TypeOrmModule.forFeature([ToolRule]), WorkspacesModule],
  controllers: [ToolRulesController],
  providers: [ToolRulesService],
  exports: [ToolRulesService],
})
export class ToolRulesModule {}
