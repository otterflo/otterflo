import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, IsNull, type Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { ToolRule, type ToolRuleValue } from '../entities/tool-rule.entity.js';
import { ASK_ONLY_TOOLS, BUTTON_TOOLS, NO_ASK_TOOLS, toolsByGroup } from '../lib/tool-catalog.js';
import { RuleChangesService } from './rule-changes.service.js';
import type { ToolRuleDto, ToolRuleOverrideDto, ToolRulesDto } from '../dto/tool-rules.dto.js';

export const DEFAULT_RULES_TEXT =
  'Changes that can be undone are allowed: reading, writing files and tasks, restoring versions, querying data sources, editing designs, generating images, sandbox commands and edits, starting subagents, routines and Guide changes. ' +
  'Searching and reading the web runs; a sandbox\'s own internet access is off. Deleting a chat, merging, secrets in chats, rewriting a pushed branch, pull requests outside the conversation\'s own branch, and every tool Otterflo doesn\'t know ask. On a person\'s Mac, commands and edits outside the drive ask.';

const toDto = (rule: ToolRule): ToolRuleDto => ({
  tool: rule.tool,
  rule: rule.rule,
  personal: rule.userId !== null,
  updatedAt: rule.updatedAt,
});

/**
 * The rules a person's runs follow, by tool name, with `*` as the workspace's default when it
 * set one. A person's own rule wins over the workspace's, except that the workspace's Off always
 * holds. Tools with no rule fall back to the catalog's default (defaultRule).
 */
export function mergeRules(
  workspace: Record<string, ToolRuleValue>,
  personal: Record<string, ToolRuleValue>,
): Record<string, ToolRuleValue> {
  const merged: Record<string, ToolRuleValue> = {};
  const tools = new Set([...Object.keys(workspace), ...Object.keys(personal)]);
  tools.delete('*');
  for (const tool of tools) {
    const fromWorkspace = workspace[tool] ?? workspace['*'];
    merged[tool] = fromWorkspace === 'off' ? 'off' : (personal[tool] ?? fromWorkspace)!;
  }
  if (workspace['*']) merged['*'] = workspace['*'];
  return merged;
}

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
    await this.upsert(workspaceId, userId, tool, 'allowed');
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
    // Secrets in chats ask each time (contracts/secrets.md, "Chats"), and so does deleting a chat
    // (contracts/product-api.md, "Pin, archive and delete").
    if (ASK_ONLY_TOOLS.has(input.tool) && input.rule === 'allowed') {
      throw invalid(
        input.tool === 'delete_chat'
          ? 'delete_chat can only be Ask or Off: deleting a chat for everyone asks each time.'
          : `${input.tool} can only be Ask or Off: a chat asks each time before a run gets a secret.`,
      );
    }
    if (input.personal) {
      await this.access.membership(actor, workspaceId);
      if (input.tool === '*') throw invalid('A personal rule names one tool. Use a workspace rule for *.');
    } else {
      await this.access.requireAdmin(actor, workspaceId, "change the workspace's tool rules");
    }
    const row = await this.upsert(workspaceId, input.personal ? actor.userId : null, input.tool, input.rule);
    return toDto(row);
  }

  async remove(actor: Actor, workspaceId: string, tool: string, personal: boolean): Promise<void> {
    if (personal) await this.access.membership(actor, workspaceId);
    else await this.access.requireAdmin(actor, workspaceId, "change the workspace's tool rules");
    const result = await this.rules.delete({ workspaceId, tool, userId: personal ? actor.userId : IsNull() });
    if (!result.affected) throw notFound('No rule for that tool.');
    this.changes.changed(workspaceId);
    await this.agentFiles.touch(workspaceId, personal ? [actor.userId] : 'everyone', 'tool_rules');
  }

  private async upsert(workspaceId: string, userId: string | null, tool: string, rule: ToolRuleValue): Promise<ToolRule> {
    // The partial unique index matching the row (see the migration).
    const target = userId ? `("workspace_id", "user_id", "tool") WHERE "user_id" IS NOT NULL` : `("workspace_id", "tool") WHERE "user_id" IS NULL`;
    const rows = (await this.dataSource.query(
      `INSERT INTO "tool_rules" ("workspace_id", "user_id", "tool", "rule") VALUES ($1, $2, $3, $4)
       ON CONFLICT ${target} DO UPDATE SET "rule" = EXCLUDED."rule", "updated_at" = now()
       RETURNING "id"`,
      [workspaceId, userId, tool, rule],
    )) as Array<{ id: string }>;
    this.changes.changed(workspaceId);
    await this.agentFiles.touch(workspaceId, userId ? [userId] : 'everyone', 'tool_rules');
    return this.rules.findOneByOrFail({ id: rows[0]!.id });
  }
}
