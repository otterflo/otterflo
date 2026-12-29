import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, IsNull, type Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { isSignedIn, requireSignedIn } from '../../auth/lib/looser.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { ToolRule, type ToolRuleValue } from '../entities/tool-rule.entity.js';
import { looserToolRules, rulesBehind, type RuleChange, type StoredRule } from '../lib/looser-rules.js';
import { mergeRules } from '../lib/merge-rules.js';
import { ASK_ONLY_TOOLS, BUTTON_TOOLS, NO_ASK_TOOLS, toolsByGroup } from '../lib/tool-catalog.js';
import { RuleChangesService } from './rule-changes.service.js';
import type { ToolRuleDto, ToolRuleOverrideDto, ToolRulesDto } from '../dto/tool-rules.dto.js';

export const DEFAULT_RULES_TEXT =
  'Changes that can be undone are allowed: reading, writing files and tasks, restoring versions, querying data sources, editing designs, generating images, sandbox commands and edits, starting subagents, routines and Guide changes. ' +
  'Searching and reading the web runs; a sandbox\'s own internet access is off. Deleting a chat, merging, letting agents do more with a plugin, secrets in chats, rewriting a pushed branch, pull requests outside the conversation\'s own branch, and every tool Otterflo doesn\'t know ask. On a person\'s Mac, commands and edits outside the drive ask.';

/** Why each of ASK_ONLY_TOOLS is never Always allow. */
const ASKS_EACH_TIME: Readonly<Record<string, string>> = {
  use_secret: 'a chat asks each time before a run gets a secret',
  delete_chat: 'deleting a chat for everyone asks each time',
  merge_pull_request: 'merging a pull request asks each time',
  change_plugin_rules: 'letting agents do more with a plugin asks each time',
};

const toDto = (rule: Pick<ToolRule, 'tool' | 'rule' | 'userId' | 'updatedAt'>): ToolRuleDto => ({
  tool: rule.tool,
  rule: rule.rule,
  personal: rule.userId !== null,
  updatedAt: rule.updatedAt,
});

export { mergeRules };

/** Tool rules (Allowed / Ask / Off), per workspace, with each person's own on top. */
@Injectable()
export class ToolRulesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(ToolRule) private readonly rules: Repository<ToolRule>,
    private readonly access: WorkspaceAccessService,
    private readonly changes: RuleChangesService,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  /** The rules runs for `userId` follow in a workspace (contracts/agent-runs.md, context `rules`). */
  async rulesFor(workspaceId: string, userId: string): Promise<Record<string, ToolRuleValue>> {
    const rows = await this.rules.find({ where: [{ workspaceId, userId: IsNull() }, { workspaceId, userId }] });
    const workspace: Record<string, ToolRuleValue> = {};
    const personal: Record<string, ToolRuleValue> = {};
    for (const row of rows) (row.userId ? personal : workspace)[row.tool] = row.rule;
    return mergeRules(workspace, personal);
  }

  /** What "Always allow" writes: the person's own Allowed rule for one tool. */
  async allowForPerson(workspaceId: string, userId: string, tool: string): Promise<void> {
    // A tool that asks each time (use_secret) saves no rule: Always allow counts as Allow once.
    if (ASK_ONLY_TOOLS.has(tool)) return;
    await this.save(this.dataSource.manager, workspaceId, { userId, tool, rule: 'allowed' });
    await this.told(workspaceId, userId);
  }

  /** The workspace's rules and the caller's own; for owners and admins, everyone else's own too (`overrides`). */
  async list(actor: Actor, workspaceId: string): Promise<ToolRulesDto> {
    const { role } = await this.access.membership(actor, workspaceId);
    const rows = await this.rules.find({
      where: [{ workspaceId, userId: IsNull() }, { workspaceId, userId: actor.userId }],
      order: { tool: 'ASC' },
    });
    return {
      workspace: rows.filter((row) => row.userId === null).map(toDto),
      personal: rows.filter((row) => row.userId !== null).map(toDto),
      defaults: DEFAULT_RULES_TEXT,
      tools: toolsByGroup(),
      ...(role === 'member' ? {} : { overrides: await this.overrides(workspaceId, actor.userId) }),
    };
  }

  /** Other members' personal rules, by person and then tool. People who left are left out. */
  private async overrides(workspaceId: string, exceptUserId: string): Promise<ToolRuleOverrideDto[]> {
    const rows: Array<{ tool: string; rule: ToolRuleValue; user_id: string; name: string; email: string; image: string | null }> =
      await this.dataSource.query(
        `SELECT r."tool", r."rule", u."id" AS "user_id", u."name", u."email", u."image"
         FROM "tool_rules" r
         JOIN "users" u ON u."id" = r."user_id"
         JOIN "workspace_members" m ON m."workspace_id" = r."workspace_id" AND m."user_id" = r."user_id"
         WHERE r."workspace_id" = $1 AND r."user_id" IS NOT NULL AND r."user_id" <> $2
         ORDER BY lower(coalesce(nullif(u."name", ''), u."email")), u."id", r."tool"`,
        [workspaceId, exceptUserId],
      );
    return rows.map((row) => ({
      tool: row.tool,
      rule: row.rule,
      user: { userId: row.user_id, name: displayName(row), image: row.image },
    }));
  }

  /** Sets a workspace rule (owners and admins) or the caller's own rule. */
  async set(actor: Actor, workspaceId: string, input: { tool: string; rule: ToolRuleValue; personal?: boolean }): Promise<ToolRuleDto> {
    // webfetch decides whether the sandbox gets the internet at all (contracts/agent-runs.md, "Rule keys").
    if (NO_ASK_TOOLS.has(input.tool) && input.rule === 'ask') {
      throw invalid(`${input.tool} can only be Allowed or Off: a sandbox can't ask before each connection.`);
    }
    // A button is the person's ask (contracts/agent-runs.md, "Fix with agent").
    if (BUTTON_TOOLS.has(input.tool) && input.rule === 'ask') {
      throw invalid(`${input.tool} can only be Allowed or Off: pressing its button is the ask.`);
    }
    // Some ask each time, whatever is set (ASK_ONLY_TOOLS).
    if (ASK_ONLY_TOOLS.has(input.tool) && input.rule === 'allowed') {
      throw invalid(`${input.tool} can only be Ask or Off: ${ASKS_EACH_TIME[input.tool] ?? 'it asks each time'}.`);
    }
    if (input.personal) {
      await this.access.membership(actor, workspaceId);
      if (input.tool === '*') throw invalid('A personal rule names one tool. Use a workspace rule for *.');
    } else {
      await this.access.requireAdmin(actor, workspaceId, "change the workspace's tool rules");
    }
    const change = { userId: input.personal ? actor.userId : null, tool: input.tool, rule: input.rule };
    const saved = isSignedIn(actor) ? await this.save(this.dataSource.manager, workspaceId, change) : await this.changeWithKey(actor, workspaceId, change);
    await this.told(workspaceId, change.userId);
    return saved!;
  }

  async remove(actor: Actor, workspaceId: string, tool: string, personal: boolean): Promise<void> {
    if (personal) await this.access.membership(actor, workspaceId);
    else await this.access.requireAdmin(actor, workspaceId, "change the workspace's tool rules");
    const userId = personal ? actor.userId : null;
    if (isSignedIn(actor)) {
      const result = await this.rules.delete({ workspaceId, tool, userId: userId ?? IsNull() });
      if (!result.affected) throw notFound('No rule for that tool.');
    } else {
      await this.changeWithKey(actor, workspaceId, { userId, tool, rule: null });
    }
    await this.told(workspaceId, userId);
  }

  /**
   * A change sent with an API key: refused when anyone's agents could do more after it
   * (contracts/product-api.md, "What an API key can't do"). The rules it is judged by stay locked
   * until it is saved. When somebody adds the same rule meanwhile, it is judged again by theirs.
   * Returns the rule as saved, or nothing when it is taken away.
   */
  private changeWithKey(actor: Actor, workspaceId: string, change: RuleChange): Promise<ToolRuleDto | undefined> {
    const { userId, tool, rule } = change;
    return this.dataSource.transaction(async (tx) => {
      for (;;) {
        const stored = (await tx.query(
          `SELECT "id", "user_id" AS "userId", "tool", "rule" FROM "tool_rules"
           WHERE "workspace_id" = $1 AND "tool" = ANY($2) AND ("user_id" IS NULL OR $3::uuid IS NULL OR "user_id" = $3)
           ORDER BY "id" FOR UPDATE`,
          [workspaceId, rulesBehind(tool), userId],
        )) as Array<StoredRule & { id: string }>;
        const own = stored.find((row) => row.tool === tool && row.userId === userId);
        if (!rule && !own) throw notFound('No rule for that tool.');
        if (looserToolRules(stored, change)) requireSignedIn(actor);
        if (!rule) {
          await tx.query('DELETE FROM "tool_rules" WHERE "id" = $1', [own!.id]);
          return undefined;
        }
        const saved = await this.save(tx, workspaceId, { userId, tool, rule }, own?.id ?? null);
        if (saved) return saved;
      }
    });
  }

  /**
   * Saves a rule over whatever is there; with `judged`, only over that one (null: only where there
   * is none). Returns it as saved, or nothing when another one is there. Nobody has to read it
   * again: it may be gone by then.
   */
  private async save(tx: EntityManager, workspaceId: string, { userId, tool, rule }: StoredRule, judged?: string | null): Promise<ToolRuleDto | undefined> {
    // The partial unique index matching the row (see the migration).
    const target = userId ? `("workspace_id", "user_id", "tool") WHERE "user_id" IS NOT NULL` : `("workspace_id", "tool") WHERE "user_id" IS NULL`;
    const rows = (await tx.query(
      `INSERT INTO "tool_rules" ("workspace_id", "user_id", "tool", "rule") VALUES ($1, $2, $3, $4)
       ON CONFLICT ${target} DO UPDATE SET "rule" = EXCLUDED."rule", "updated_at" = now() ${judged === undefined ? '' : 'WHERE "tool_rules"."id" = $5'}
       RETURNING "tool", "rule", "user_id" AS "userId", "updated_at" AS "updatedAt"`,
      [workspaceId, userId, tool, rule, ...(judged === undefined ? [] : [judged])],
    )) as Array<Pick<ToolRule, 'tool' | 'rule' | 'userId' | 'updatedAt'>>;
    return rows[0] && toDto(rows[0]);
  }

  /** From here on runs go by the rule as it is now, and the files that name people's rules are written again. */
  private async told(workspaceId: string, userId: string | null): Promise<void> {
    this.changes.changed(workspaceId);
    await this.agentFiles.touch(workspaceId, userId ? [userId] : 'everyone', 'tool_rules');
  }
}
