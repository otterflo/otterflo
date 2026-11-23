import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ToolRule } from './entities/tool-rule.entity.js';
import { ToolRulesController } from './controllers/tool-rules.controller.js';
import { RuleChangesService } from './services/rule-changes.service.js';
import { ToolRulesService } from './services/tool-rules.service.js';

/** Allowed / Ask / Off rules for the tools agents use, and the signal that they changed. */
@Module({
  imports: [TypeOrmModule.forFeature([ToolRule]), WorkspacesModule],
  controllers: [ToolRulesController],
  providers: [ToolRulesService, RuleChangesService],
  exports: [ToolRulesService, RuleChangesService],
})
export class ToolRulesModule {}
