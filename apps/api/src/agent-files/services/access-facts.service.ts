import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { readMountEntries } from '../../github/lib/mount-entries.js';
import { type AccountRow, accountReaches, PluginAccountsService, providerName, type Reach } from '../../plugins/services/plugin-accounts.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { cappedMode, runRules } from '../../runs/lib/run-modes.js';
import type { RunStorageNarrowing } from '../../runs/lib/run-storage.js';
import { DEFAULT_RUN_MODE } from '../../runs/lib/run-types.js';
import { RunStorageService } from '../../runs/services/run-storage.service.js';
import { applies } from '../../secrets/lib/secret-rules.js';
import { SecretRunsService, USE_SECRET } from '../../secrets/services/secret-runs.service.js';
import { SecretsService } from '../../secrets/services/secrets.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { audienceFor, tableRulesFor } from '../../sources/lib/rules.js';
import type { Audience, SourceCatalog, SourceRules } from '../../sources/lib/source-types.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import { ToolRulesService } from '../../tool-rules/services/tool-rules.service.js';
import { runInstructionTeams } from '../lib/instructions.js';
import type { AccessFacts, AccessReach } from '../lib/your-access.js';

/** The person the files are for, in their workspace. */
export interface FactsPerson {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  personName: string;
  role: WorkspaceRole;
}

/** What a run reaches, as its context works it out (RunStorageService). */
export interface FactsRun {
  run: Run;
  /** A task run's folder, as the task is now. */
  folder: { path: string; rootId: string } | null;
  /** A chat run's focus's share root, its team's or its project's (contracts/agent-runs.md, "A chat's focus"): that team's instructions come too. */
  focusRootId?: string | null;
  narrowing: RunStorageNarrowing | null;
  /** The run's rules, with its mode: for a run that plans first, the ones once its plan is approved (RunsService.rulesOnceApproved). */
  rules: Record<string, ToolRuleValue>;
  remote: boolean;
}

interface TeamRow {
  id: string;
  name: string;
  rootId: string;
  isGeneral: boolean;
  /** The person is in it (General: everyone). */
  member: boolean;
}

/** The facts, and the teams whose instructions the files carry. */
export interface GatheredFacts {
  facts: AccessFacts;
  instructionTeams: Array<{ id: string; name: string }>;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en');

/**
 * What "Your access" says (contracts/agents-anywhere.md, "Your access"), read now: for a person,
 * what they can open, use and change; for a run, what its reach leaves of that: a task run's team
 * folder and what everyone in its team can open, a shared chat's run what every reader can.
 */
@Injectable()
export class AccessFactsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shareRoots: ShareRootsService,
    private readonly plugins: PluginAccountsService,
    private readonly toolRules: ToolRulesService,
    private readonly settings: AgentSettingsService,
    private readonly secrets: SecretsService,
    private readonly secretRuns: SecretRunsService,
    private readonly runStorage: RunStorageService,
  ) {}

  async ofPerson(person: FactsPerson): Promise<GatheredFacts> {
    const [teams, access, settings, rules] = await Promise.all([
      this.teams(person.workspaceId, person.userId),
      this.shareRoots.accessOf(person.workspaceId, person.userId),
      this.settings.resolved(person.workspaceId),
      this.toolRules.rulesFor(person.workspaceId, person.userId),
    ]);
    const open = teams.filter((team) => access.all || access.roots.has(team.rootId));
    const mode = cappedMode(DEFAULT_RUN_MODE, settings.maxRunMode);
    const applied = runRules(mode, rules);
    const mine = teams.filter((team) => team.member);
    const [shared, plugins, secrets, monthly] = await Promise.all([
      this.sharedFacts(person, open, mine),
      this.pluginsOf(person, mine, null),
      this.secretsOfPerson(person.workspaceId, open, applied),
      this.monthly(person, mine),
    ]);
    return {
      facts: {
        ...this.base(person, mine, { kind: 'person' }),
        folders: open.map((team) => ({ path: `/${team.name}`, canEdit: true })),
        ...shared,
        plugins,
        secrets,
        budgets: { runCents: settings.runBudgetCaps[person.role], monthly },
        rules: applied,
        mode,
        cap: settings.maxRunMode,
        sandbox: false,
      },
      instructionTeams: mine.map(({ id, name }) => ({ id, name })),
    };
  }

  async ofRun(person: FactsPerson, input: FactsRun): Promise<GatheredFacts> {
    const { run, folder, narrowing } = input;
    const [teams, access, settings] = await Promise.all([
      this.teams(person.workspaceId, person.userId),
      this.shareRoots.accessOf(person.workspaceId, person.userId),
      this.settings.resolved(person.workspaceId),
    ]);
    const only = narrowing?.roots ? new Set(narrowing.roots) : null;
    const reachable = (rootId: string) => (access.all || access.roots.has(rootId)) && (!only || only.has(rootId) || rootId === folder?.rootId);
    const open = teams.filter((team) => reachable(team.rootId));
    const mine = teams.filter((team) => team.member);
    const taskTeam = folder ? teams.find((team) => team.rootId === folder.rootId) ?? null : null;
    const reach: AccessReach = run.kind === 'task' ? { kind: 'task', team: taskTeam?.name ?? 'its team', folder: folder?.path ?? '/' } : { kind: 'chat', shared: !!narrowing?.shared };
    // A task run's tools reach its team folder's databases only, as its file tools do (contracts/data-sources.md, "MCP tools").
    const sourceRoots = run.kind === 'task' ? open.filter((team) => team.rootId === folder?.rootId) : open;
    const charged = run.kind === 'task' ? (taskTeam ? [taskTeam] : []) : [];
    const [shared, plugins, secrets, monthly] = await Promise.all([
      this.sharedFacts(person, open, mine, sourceRoots),
      this.pluginsOf(person, mine, run.kind === 'task' ? { run, folder } : null),
      input.remote ? Promise.resolve([]) : this.secretRuns.refsFor(run, { remote: false }).then((refs) => [...new Set(refs.map((ref) => ref.name))].sort()),
      this.monthly(person, charged),
    ]);
    return {
      facts: {
        // Its readers may not open the person's other teams' folders: not even their names.
        ...this.base(person, mine.filter((team) => reachable(team.rootId)), reach),
        // A task run writes its task's team folder only; a chat run changes files through the tools, as its person may.
        folders: open.map((team) => ({ path: `/${team.name}`, canEdit: run.kind === 'chat' || team.rootId === folder?.rootId })),
        ...shared,
        plugins,
        secrets,
        budgets: { runCents: run.budget.maxCostCents, monthly },
        rules: input.rules,
        // Plan first: the rules above are the ones once its plan is approved, and "Your access" says so.
        planFirst: run.planStatus === 'planning',
        // Ask: every change asks, and "Your access" says so (contracts/agent-runs.md, "Ask").
        ask: run.permissionMode === 'ask',
        mode: cappedMode(run.mode ?? DEFAULT_RUN_MODE, settings.maxRunMode),
        cap: settings.maxRunMode,
        // Every run works in a sandbox, the built-in agent's too (contracts/builtin-agent.md): its
        // shell, edits and pushes have rules, and "Your access" lists them.
        sandbox: true,
      },
      instructionTeams: runInstructionTeams(run.kind, teams, reachable, folder?.rootId ?? null, input.focusRootId ?? null),
    };
  }

  private base(person: FactsPerson, mine: TeamRow[], reach: AccessReach) {
    return {
      personName: person.personName,
      role: person.role,
      workspaceName: person.workspaceName,
      teams: mine.filter((team) => !team.isGeneral).map((team) => team.name),
      reach,
    };
  }

  /** The workspace's teams, General first, with whether the person is in each. */
  private async teams(workspaceId: string, userId: string): Promise<TeamRow[]> {
    const rows: Array<{ id: string; name: string; root_id: string; is_general: boolean; member: boolean }> = await this.db.query(
      `SELECT t."id", t."name", t."root_id", t."is_general",
              (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2)) AS "member"
       FROM "teams" t WHERE t."workspace_id" = $1`,
      [workspaceId, userId],
    );
    const teams = rows.map((row) => ({ id: row.id, name: row.name, rootId: row.root_id, isGeneral: row.is_general, member: row.member }));
    return [...teams.filter((team) => team.isGeneral), ...teams.filter((team) => !team.isGeneral).sort(byName)];
  }

  /** Repos, GitHub and databases in the folders reached. `sourceRoots`: where its databases may be (a task run's folder). */
  private async sharedFacts(person: FactsPerson, open: TeamRow[], mine: TeamRow[], sourceRoots: TeamRow[] = open) {
    const roots = new Set(open.map((team) => team.rootId));
    const [mounts, installations, sources] = await Promise.all([
      readMountEntries(this.db, person.workspaceId),
      this.db.query(`SELECT "suspended_at" FROM "github_installations" WHERE "workspace_id" = $1`, [person.workspaceId]) as Promise<Array<{ suspended_at: Date | null }>>,
      this.db.query(`SELECT "id", "name", "kind", "team_id", "audiences", "rules", "catalog" FROM "sources" WHERE "workspace_id" = $1`, [person.workspaceId]) as Promise<
        Array<{ id: string; name: string; kind: string; team_id: string; audiences: Audience[]; rules: SourceRules; catalog: SourceCatalog | null }>
      >,
    ]);
    const teamOf = new Map(sourceRoots.map((team) => [team.id, team]));
    const theirTeams = mine.map((team) => team.id);
    const databases = sources
      .filter((source) => teamOf.has(source.team_id))
      .sort(byName)
      .map((source) => {
        // The person's audience, by their teams: managing a source shows nothing more (contracts/data-sources.md, "Audiences").
        const audience = audienceFor(source.audiences ?? [], theirTeams);
        const tables = tableRulesFor(source.catalog, source.rules ?? {}, audience?.id ?? null);
        const masked = tables.some((table) => Object.values(table.columns).some((column) => column.access === 'masked'));
        return { name: source.name, folder: `/${teamOf.get(source.team_id)!.name}`, kind: source.kind, audience: audience?.name ?? null, masked };
      });
    const installation = installations[0];
    return {
      repos: mounts.filter((mount) => roots.has(mount.rootId)).map((mount) => ({ path: mount.path, repo: mount.repo, branch: mount.defaultBranch })),
      github: (installation ? (installation.suspended_at ? 'suspended' : 'connected') : 'none') as AccessFacts['github'],
      databases,
    };
  }

  /**
   * The app accounts the person (or a chat run of theirs) can use; a task run's are those kept from
   * its start, every member of its team could use, and that its folder still reaches.
   */
  private async pluginsOf(person: FactsPerson, mine: TeamRow[], task: { run: Run; folder: { path: string; rootId: string } | null } | null): Promise<AccessFacts['plugins']> {
    const kept = task ? new Set((await this.runStorage.pluginScopeFor(task.run))?.accounts ?? []) : null;
    const accounts = (await this.plugins.rows(person.workspaceId, `a."status" <> 'disconnected'`)).filter((account) => !kept || kept.has(account.id));
    if (!accounts.length) return [];
    const entries = await this.plugins.entries(accounts.map((account) => account.id));
    const reach: Reach = {
      workspaceId: person.workspaceId,
      userId: person.userId,
      role: person.role,
      teamIds: new Set(mine.map((team) => team.id)),
      kind: task ? 'task' : 'chat',
      folder: task?.folder ?? null,
    };
    return accounts
      .filter((account) => accountReaches(account, entries.get(account.id) ?? [], reach))
      .map((account: AccountRow) => ({
        name: account.name,
        handle: account.handle,
        providerName: providerName(account.provider),
        whose: account.owner_kind === 'workspace' ? ('workspace' as const) : ('yours' as const),
        abilities: this.plugins.abilities(account, null).map((ability) => ({ id: ability.id, rule: ability.rule })),
      }));
  }

  /**
   * The names a run of the person's could get (contracts/secrets.md): set for the whole workspace,
   * or for a folder or repo in a team folder they can open, for some kind of run. A secret only
   * chats may use is left out when the person's `use_secret` is Off.
   */
  private async secretsOfPerson(workspaceId: string, open: TeamRow[], rules: Record<string, ToolRuleValue>): Promise<string[]> {
    const chats = ruleForTool(USE_SECRET, rules, false) !== 'off';
    const reach = new Set(open.map((team) => team.id));
    const rows = await this.secrets.rows(workspaceId);
    const names = rows
      .filter((row) => row.uses.some((use) => use !== 'chats' || chats))
      .filter((row) => applies(row, { folder: null, checkouts: [], reach }))
      .map((row) => row.name);
    return [...new Set(names)].sort();
  }

  /** The monthly budgets that charge the person's runs: theirs, the teams' given, and the workspace's. */
  private async monthly(person: FactsPerson, teams: TeamRow[]): Promise<AccessFacts['budgets']['monthly']> {
    const rows: Array<{ scope: string; team_id: string | null; user_id: string | null; limit_cents: number }> = await this.db.query(
      `SELECT "scope", "team_id", "user_id", "limit_cents" FROM "spend_budgets" WHERE "workspace_id" = $1`,
      [person.workspaceId],
    );
    const out: AccessFacts['budgets']['monthly'] = [];
    const mineRow = rows.find((row) => row.scope === 'person' && row.user_id?.toLowerCase() === person.userId.toLowerCase());
    if (mineRow) out.push({ name: 'yours', limitCents: mineRow.limit_cents });
    for (const team of teams) {
      const row = rows.find((candidate) => candidate.scope === 'team' && candidate.team_id === team.id);
      if (row) out.push({ name: team.name, limitCents: row.limit_cents });
    }
    const workspace = rows.find((row) => row.scope === 'workspace');
    if (workspace) out.push({ name: person.workspaceName, limitCents: workspace.limit_cents });
    return out;
  }
}
