import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { DocumentWorkersModule } from '../documents/document-workers.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SkillCatalogController } from './controllers/skill-catalog.controller.js';
import { SkillNotesController, SkillsController } from './controllers/skills.controller.js';
import { RunSkill } from './entities/run-skill.entity.js';
import { SkillChange } from './entities/skill-change.entity.js';
import { SkillImport } from './entities/skill-import.entity.js';
import { SkillIndexWorkspace, SkillSettingsRow, TeamSkillSettingsRow } from './entities/skill-settings.entity.js';
import { SkillSource } from './entities/skill-source.entity.js';
import { SkillState } from './entities/skill-state.entity.js';
import { SkillUse } from './entities/skill-use.entity.js';
import { Skill } from './entities/skill.entity.js';
import { WorkspaceSkillFile } from './entities/workspace-skill-file.entity.js';
import { SkillAccessService } from './services/skill-access.service.js';
import { SkillCatalogService } from './services/skill-catalog.service.js';
import { SkillImportsService } from './services/skill-imports.service.js';
import { SkillIndexConsumer } from './services/skill-index.consumer.js';
import { SkillIndexService } from './services/skill-index.service.js';
import { SkillRunStartService } from './services/skill-run-start.service.js';
import { SkillStepsService } from './services/skill-steps.service.js';
import { SkillStorageService } from './services/skill-storage.service.js';
import { SkillToolsService } from './services/skill-tools.service.js';
import { SkillWriterService } from './services/skill-writer.service.js';
import { SkillsService } from './services/skills.service.js';
import { WorkspaceSkillsService } from './services/workspace-skills.service.js';

/**
 * Skills (contracts/skills.md): folders holding a SKILL.md, indexed from the files (the
 * `api-skills` consumer) and Otterflo's own store for the workspace's, scanned, listed at a run's
 * start in its own section of the generated files and the built-in agent's guide, copied into
 * coding agents' skills folders (the context's `skills`) and a person's Mac, used through
 * list_skills and use_skill and changed through save_skill and delete_skill on the MCP server,
 * each use a step placed at its skill's folder. Also the routes, imports, the verified skills
 * (contracts/skills-catalog.md) and Settings › Skills.
 * The generated files' sections, the context's parts, the steps' hooks and places are seams the
 * other modules give it, so none of them depends on this one.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Skill, SkillState, SkillSource, SkillUse, RunSkill, SkillChange, SkillImport, WorkspaceSkillFile, SkillSettingsRow, TeamSkillSettingsRow, SkillIndexWorkspace]),
    WorkspacesModule,
    TokensModule,
    TasksModule,
    RunsModule,
    SharingModule,
    SecretsModule,
    ToolRulesModule,
    DocumentWorkersModule,
    CloudModule,
    forwardRef(() => McpModule),
  ],
  // The verified skills' routes first: `/skills/catalog` is never read as a skill's id.
  controllers: [SkillCatalogController, SkillsController, SkillNotesController],
  providers: [
    SkillStorageService,
    SkillIndexService,
    SkillIndexConsumer,
    SkillAccessService,
    WorkspaceSkillsService,
    SkillWriterService,
    SkillsService,
    SkillRunStartService,
    SkillStepsService,
    SkillToolsService,
    SkillImportsService,
    SkillCatalogService,
  ],
  // SkillToolsService and SkillsService (Settings › Skills): the MCP server's skill tools. SkillIndexService: teams and members drop a place's skills at once.
  exports: [SkillToolsService, SkillsService, SkillIndexService],
})
export class SkillsModule {}
