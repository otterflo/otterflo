import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, invalid } from '../../common/lib/errors.js';
import { mediaTypeFor } from '../../mcp/lib/paths.js';
import type { SourceCheckDto, SourceDto } from '../../sources/dto/sources.dto.js';
import type { Level, Mask } from '../../sources/lib/source-types.js';
import { suggest } from '../../sources/lib/suggestions.js';
import { SourcesService } from '../../sources/services/sources.service.js';
import type { TeamDto } from '../../teams/dto/teams.dto.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import type { ConfirmTeamsDto, DatabaseRulesDto, OnboardingDatabaseDto } from '../dto/onboarding.dto.js';
import type { ConfirmedTeamsDto, PeopleDto, TeamSuggestionsDto, UploadsFolderDto } from '../dto/onboarding-views.dto.js';
import { UPLOADS_FOLDER } from '../lib/company-files.js';
import { SUGGESTION_COLORS, starterContent, suggestedTeams } from '../lib/team-suggestions.js';
import { companyDomainOf, DomainJoinService } from './domain-join.service.js';
import { OnboardingFilesService } from './onboarding-files.service.js';
import { OnboardingViewerService } from './onboarding-viewer.service.js';
import { OnboardingService } from './onboarding.service.js';

const MARKDOWN = mediaTypeFor('starter.md');
const unavailableMessage = 'No runner answered to test the connection. Test it again in a moment.';
/** The audience a database set up in onboarding gets: General, so every member. */
const EVERYONE = 'Everyone';

/** A column the name rules don't show as it is: personal (masked) or a secret (hidden). */
export interface PersonalColumn {
  schema: string;
  table: string;
  column: string;
  type: string;
  mask: Mask;
  reason: string;
  kind: 'personal' | 'secret';
  /** What Everyone gets unless the person changes it: the recommended team level. */
  level: 'masked' | 'hidden';
}

/** Teams (W57), people (W58) and tools (W59): what each step needs beyond the existing endpoints. */
@Injectable()
export class OnboardingStepsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly onboarding: OnboardingService,
    private readonly teams: TeamsService,
    private readonly sources: SourcesService,
    private readonly files: OnboardingFilesService,
    private readonly viewers: OnboardingViewerService,
    private readonly domainJoin: DomainJoinService,
  ) {}

  // --- teams -------------------------------------------------------------------------------

  async teamSuggestions(actor: Actor, workspaceId: string): Promise<TeamSuggestionsDto> {
    const record = await this.onboarding.record(actor, workspaceId);
    return { businessType: record.company.businessType, suggested: suggestedTeams(record.company.businessType) };
  }

  /**
   * Creates the chosen teams through the teams code, with their starter folders and files, as
   * Otterflo for the caller. A team whose name exists already is kept as it is, so a retry is safe.
   */
  async confirmTeams(actor: Actor, workspaceId: string, input: ConfirmTeamsDto): Promise<ConfirmedTeamsDto> {
    const record = await this.onboarding.record(actor, workspaceId, { open: true });
    const suggestions = suggestedTeams(record.company.businessType);
    const existing = await this.teams.list(actor, workspaceId);
    const confirmed: TeamDto[] = [];
    const made: Array<{ team: TeamDto; starters: string[] }> = [];
    for (const [index, wanted] of input.teams.entries()) {
      const key = wanted.name.toLowerCase();
      const found = existing.find((team) => team.name.toLowerCase() === key);
      if (found) {
        if (!confirmed.includes(found)) confirmed.push(found);
        continue;
      }
      const suggestion = suggestions.find((team) => team.name.toLowerCase() === key);
      const team = await this.teams.create(actor, workspaceId, {
        name: wanted.name,
        color: wanted.color ?? suggestion?.color ?? SUGGESTION_COLORS[index % SUGGESTION_COLORS.length]!,
        ...(wanted.icon ?? suggestion?.icon ? { icon: wanted.icon ?? suggestion!.icon } : {}),
      });
      existing.push(team);
      confirmed.push(team);
      made.push({ team, starters: wanted.starters ?? suggestion?.starters ?? [] });
    }
    if (made.some(({ starters }) => starters.length)) {
      await this.files.guard(async () => {
        const files = await this.files.asOtterflo(actor, workspaceId);
        for (const { team, starters } of made) {
          for (const starter of starters) {
            if (starter.endsWith('/')) await files.folder(`/${team.name}/${starter.slice(0, -1)}`);
            else await files.create(`/${team.name}/${starter}`, Buffer.from(starterContent(starter)), MARKDOWN);
          }
        }
      });
    }
    const ids = confirmed.filter((team) => !team.isGeneral).map((team) => team.id);
    const saved = await this.onboarding.settle(record, 'teams', 'done', ({ teams }) => ({ teams: [...new Set([...(teams ?? []), ...ids])] }));
    return { teams: confirmed, onboarding: await this.onboarding.view(saved) };
  }

  // --- people ------------------------------------------------------------------------------

  /** Colleagues already on Otterflo: verified accounts on the caller's verified domain, not in the workspace. */
  async people(actor: Actor, workspaceId: string): Promise<PeopleDto> {
    await this.onboarding.record(actor, workspaceId);
    const viewer = await this.viewers.fromActor(actor);
    const { domain } = companyDomainOf(viewer);
    const suggested = domain
      ? ((await this.dataSource.query(
          `SELECT u."id" AS "userId", u."name", u."email", u."image" FROM "users" u
           WHERE u."email_verified" AND lower(split_part(u."email", '@', 2)) = $1
             AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = $2 AND m."user_id" = u."id")
             AND NOT EXISTS (SELECT 1 FROM "user_settings" s WHERE s."user_id" = u."id" AND NOT s."suggest_to_colleagues")
           ORDER BY lower(u."name"), u."email" LIMIT 50`,
          [domain, workspaceId],
        )) as Array<{ userId: string; name: string; email: string; image: string | null }>)
      : [];
    return {
      domain,
      suggested: suggested.map((person) => ({ ...person, name: person.name || person.email })),
      domainJoin: await this.domainJoin.get(actor, workspaceId),
    };
  }

  // --- tools -------------------------------------------------------------------------------

  /**
   * Connects a database through the data sources code: creates the source (General by default),
   * tests it, and lists its columns that look personal with their suggested masks.
   */
  async database(actor: Actor, workspaceId: string, input: OnboardingDatabaseDto): Promise<{ source: SourceDto; check: SourceCheckDto; personal: PersonalColumn[]; columns: number }> {
    const record = await this.onboarding.record(actor, workspaceId, { open: true });
    const teamId = input.teamId ?? (await this.generalTeamId(workspaceId));
    const created = await this.sources.create(actor, workspaceId, {
      name: input.name,
      kind: 'postgres',
      teamId,
      connection: input.connection,
      ...(input.schemas ? { schemas: input.schemas } : {}),
    });
    await this.onboarding.write(record, ({ choices }) => ({ choices: { ...choices, sourceId: created.id } }));
    // No runner answering keeps the source, untested: the screen offers to test it again.
    const tested = await this.sources.test(actor, created.id).catch((error: unknown) => {
      if (error instanceof AppError && error.code === 'unavailable') return null;
      throw error;
    });
    const source = tested?.source ?? created;
    const check: SourceCheckDto = tested?.check ?? { status: 'untested', message: unavailableMessage, problems: [unavailableMessage], warnings: [], serverVersion: null, tables: 0 };
    const rules = await this.sources.rules(actor, created.id);
    const personal: PersonalColumn[] = [];
    let columns = 0;
    for (const table of rules.tables) {
      for (const column of table.columns) {
        columns += 1;
        const suggestion = column.suggestion;
        if (suggestion) personal.push({ schema: table.schema, table: table.name, column: column.name, type: column.type, mask: suggestion.mask, reason: suggestion.reason, kind: suggestion.kind, level: suggestion.access });
      }
    }
    return { source, check, personal, columns };
  }

  /**
   * What the person confirmed for the database (W59): an audience Everyone (General) on the
   * recommended rules (contracts/data-sources.md, "Name rules"): secrets hidden, personal columns
   * masked with their mask, the rest visible; the default audience sees the visible ones only.
   * `columns` overrides any column. Replaces the source's audiences and rules.
   */
  async databaseRules(actor: Actor, workspaceId: string, sourceId: string, input: DatabaseRulesDto) {
    const record = await this.onboarding.record(actor, workspaceId, { open: true });
    const source = await this.sources.get(actor, sourceId);
    if (source.workspaceId !== workspaceId) throw invalid('That source is not in this workspace.');
    const generalId = await this.generalTeamId(workspaceId);
    const [everyone] = await this.sources.putAudiences(actor, sourceId, { audiences: [{ name: EVERYONE, teamIds: [generalId] }] });
    const current = await this.sources.rules(actor, sourceId);
    const overrides = new Map((input.columns ?? []).map((entry) => [`${entry.schema}\u0000${entry.table}\u0000${entry.column}`, entry]));
    const known = new Set<string>();
    const columns: Array<{ schema: string; table: string; column: string; default: 'visible' | 'hidden'; audiences: Record<string, Level>; mask: Mask }> = [];
    for (const table of current.tables) {
      for (const column of table.columns) {
        const key = `${table.schema}\u0000${table.name}\u0000${column.name}`;
        known.add(key);
        const suggestion = suggest(column.name, table.name);
        const override = overrides.get(key);
        const level: Level = override?.level ?? suggestion?.access ?? 'visible';
        const mask: Mask = override?.mask ?? suggestion?.mask ?? 'full';
        columns.push({
          schema: table.schema,
          table: table.name,
          column: column.name,
          audiences: { [everyone!.id]: level },
          default: level === 'visible' ? 'visible' : 'hidden',
          mask,
        });
      }
    }
    const unknown = [...overrides.keys()].find((key) => !known.has(key));
    if (unknown) throw invalid(`The last introspection found no column ${unknown.split('\u0000').join('.')}. Test the connection first.`);
    const rules = columns.length ? await this.sources.patchRules(actor, sourceId, { columns }) : current;
    await this.onboarding.write(record, ({ choices }) => ({ choices: { ...choices, sourceId } }));
    return rules;
  }

  /** Makes `<Team>/Uploads` (General by default) as the caller, for the storage flow's uploads. */
  async uploads(actor: Actor, workspaceId: string, teamId: string | undefined): Promise<UploadsFolderDto> {
    const record = await this.onboarding.record(actor, workspaceId, { open: true });
    const teams = await this.teams.list(actor, workspaceId);
    const team = teamId ? teams.find((candidate) => candidate.id === teamId) : teams.find((candidate) => candidate.isGeneral);
    if (!team) throw invalid('That team folder is not in this workspace.');
    const folder = await this.files.guard(async () => (await this.files.as(actor, workspaceId)).folder(`/${team.name}/${UPLOADS_FOLDER}`));
    await this.onboarding.write(record, ({ choices }) => ({ choices: { ...choices, uploads: { id: folder.id, path: folder.path } } }));
    return { folder: { id: folder.id, path: folder.path } };
  }

  private async generalTeamId(workspaceId: string): Promise<string> {
    const rows = (await this.dataSource.query(`SELECT "id" FROM "teams" WHERE "workspace_id" = $1 AND "is_general" LIMIT 1`, [workspaceId])) as Array<{ id: string }>;
    if (!rows[0]) throw invalid('This workspace has no General folder.');
    return rows[0].id;
  }
}
