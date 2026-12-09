import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunStepHooks, type StartedStep } from '../../runs/services/run-step-hooks.js';
import { OTTERFLO_SERVER, skillStepName } from '../../sharing/lib/step-places.js';
import { type RunSkillPlace, SkillStepPlaces } from '../../sharing/services/skill-step-places.service.js';
import { placeKey } from '../lib/run-list.js';
import { type SkillScope, whereOf } from '../lib/skill-types.js';

interface RunSkillRow {
  skill_id: string;
  name: string;
  path: string;
  root_id: string | null;
  shadowed_by: string | null;
  title: string | null;
  scope: SkillScope | null;
  team_name: string | null;
  project_name: string | null;
  skill_name: string | null;
}

/** Steps that only use a skill (not save_skill or delete_skill, whose own lines say what they did). */
const isUse = (tool: { name: string; server: string }) => !(tool.server === OTTERFLO_SERVER && (tool.name === 'save_skill' || tool.name === 'delete_skill'));

/**
 * "Used the … skill" steps (contracts/skills.md, '"Used skill" steps'): the skill a step names is
 * mapped back through `run_skills` to the skill the run was given, its use is recorded
 * (`skill_uses`), the step's stored data names it (id, name, title), and the share roots place
 * the step at its folder (hidden parts).
 */
@Injectable()
export class SkillStepsService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly places: SkillStepPlaces,
    private readonly hooks: RunStepHooks,
  ) {}

  onModuleInit(): void {
    this.places.use({ skillOf: (runId, name) => this.placeOf(runId, name), rootsOf: (runId) => this.rootsOf(runId) });
    this.hooks.add((run, step, input) => this.started(run, step, input));
  }

  /** The skill a run gave this name: its name in the run, `<place>/<name>` for a shadowed one, its title or its id. */
  async skillOf(runId: string, given: string): Promise<RunSkillRow | null> {
    if (!isUuid(runId)) return null;
    const rows: RunSkillRow[] = await this.db.query(
      `SELECT rs."skill_id", rs."name", rs."path", rs."root_id", rs."shadowed_by", s."title", s."scope", s."name" AS "skill_name", t."name" AS "team_name", p."name" AS "project_name"
       FROM "run_skills" rs LEFT JOIN "skills" s ON s."id" = rs."skill_id" LEFT JOIN "teams" t ON t."id" = s."team_id" LEFT JOIN "project_index" p ON p."id" = s."project_id"
       WHERE rs."run_id" = $1`,
      [runId],
    );
    const wanted = given.trim().toLowerCase();
    const slash = wanted.lastIndexOf('/');
    if (slash > 0) {
      const [place, name] = [wanted.slice(0, slash), wanted.slice(slash + 1)];
      const hit = rows.find((row) => row.name === name && row.scope && placeKey({ scope: row.scope, where: whereOf({ scope: row.scope, teamName: row.team_name, projectName: row.project_name }, '') }) === place);
      if (hit) return hit;
    }
    return (
      rows.find((row) => !row.shadowed_by && row.name === wanted) ??
      rows.find((row) => row.skill_id === given.trim()) ??
      rows.find((row) => !row.shadowed_by && row.title?.toLowerCase() === wanted) ??
      null
    );
  }

  private async placeOf(runId: string, name: string): Promise<RunSkillPlace | null> {
    const row = await this.skillOf(runId, name);
    return row ? { rootId: row.root_id, path: row.path } : null;
  }

  /** The folders of every skill a run listed or copied: where its list_skills works. */
  private async rootsOf(runId: string): Promise<string[]> {
    if (!isUuid(runId)) return [];
    const rows: Array<{ root_id: string }> = await this.db.query(`SELECT DISTINCT "root_id" FROM "run_skills" WHERE "run_id" = $1 AND "root_id" IS NOT NULL`, [runId]);
    return rows.map((row) => row.root_id);
  }

  /** A step as it starts: a use of a skill the run was given is recorded once, and the step names its skill. */
  async started(run: Run, step: StartedStep, input: unknown): Promise<Record<string, unknown> | null> {
    const name = skillStepName(step.tool, input);
    if (!name) return null;
    const skill = await this.skillOf(run.id, name);
    if (!skill) return null;
    if (isUse(step.tool)) {
      await this.db.query(
        `INSERT INTO "skill_uses" ("workspace_id", "skill_id", "run_id", "user_id", "agent", "via", "step_id")
         SELECT $1, $2, $3, $4, $5, $6, $7 WHERE NOT EXISTS (SELECT 1 FROM "skill_uses" WHERE "run_id" = $3 AND "step_id" = $7)`,
        [run.workspaceId, skill.skill_id, run.id, run.startedBy, JSON.stringify({ id: run.agent.id, name: run.agent.name }), step.tool.server === OTTERFLO_SERVER ? 'mcp' : 'native', step.stepId],
      );
    }
    return { skill: { id: skill.skill_id, name: skill.name, title: skill.title ?? skill.name } };
  }
}
