import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { invalid } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import { folderKey, type Reader, readerFor, type TeamRoot, withMyFiles } from '../lib/hidden-parts.js';
import { type ChatUsed, type HelperShareCheck, hiddenFrom, type PersonHidden, SHARED_NOTHING, shareCheckOf, teamShare } from '../lib/helper-share.js';
import { pluginReaderFor } from '../lib/plugin-uses.js';
import { sourceReaderFor } from '../lib/source-uses.js';
import { ChatUsesService } from './chat-uses.service.js';
import { PluginUsesService } from './plugin-uses.service.js';
import { ShareRootsService } from './share-roots.service.js';
import { SourceUsesService } from './source-uses.service.js';

export type { HelperShareCheck, HelperShareTeam } from '../lib/helper-share.js';

/** A team as the check needs it. */
interface TeamRow extends TeamRoot {
  general: boolean;
}

/** A member of the workspace: whether they manage it, their teams (General included) and their My files. */
interface Member {
  userId: string;
  manager: boolean;
  teamIds: Set<string>;
  ownRoot: string | null;
}

/**
 * The share-check before a chat run starts agents (contracts/chat-sharing.md, "Endpoints", "Before a
 * chat run starts agents"; contracts/agent-swarms.md, "A private chat starting team tasks"). The
 * `start_helpers` gate calls `check` with the lead run and the team of each helper of the call: when
 * the chat used something (folders, its own files, someone's My files, data sources, app accounts)
 * that one of the people who will see a helper's task couldn't open, the call always asks, and its
 * card says what and to whom; folders the chat only listed (its workspace map) are worded as
 * listed, not used. Those people are the team's members and the workspace's owners and
 * admins, who open every team folder; none of them reads the chat, so its own files count as a
 * folder they can't open. A task lead's helpers are in its own team, which read all it read: no
 * check. A local agent's lead isn't a run: the gate asks by the connection's rule.
 */
@Injectable()
export class HelperShareCheckService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly shareRoots: ShareRootsService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly chatUses: ChatUsesService,
  ) {}

  /**
   * `teams`: the team of each helper of the call, once per helper (by id, name or key, as
   * `start_helpers` takes `team`; a retry's is its helper's). `ask: false` for a lead that isn't a
   * chat run, and when nothing the chat used would be hidden from anyone who will see the tasks.
   */
  async check(leadRunId: string, teams: readonly string[]): Promise<HelperShareCheck> {
    const leads: Array<{ kind: string; chat_id: string | null; workspace_id: string; started_by: string }> = isUuid(leadRunId)
      ? await this.dataSource.query(`SELECT "kind", "chat_id", "workspace_id", "started_by" FROM "runs" WHERE "id" = $1`, [leadRunId])
      : [];
    const lead = leads[0];
    if (!lead || lead.kind !== 'chat' || !lead.chat_id || !teams.length) return SHARED_NOTHING;
    const workspaceId = lead.workspace_id;
    const chat = { id: lead.chat_id, workspaceId };
    const all = await this.teams(workspaceId);
    const asked = this.tasksByTeam(all, teams);
    const abouts = await this.chatUses.abouts(chat, lead.started_by);

    const [roots, listed, sources, accounts, called, files] = await Promise.all([
      // What was used, not what will be hidden: the records of what its runs were told count too.
      this.chatUses.roots(chat, all, abouts, { records: true }),
      // Folders the chat only listed (its workspace map) still count, but the card says so.
      this.chatUses.listedOnly(chat, all, abouts),
      this.sourceUses.sources(workspaceId),
      this.pluginUses.accounts(workspaceId),
      // The same for the calls' own records.
      this.chatUses.accounts(chat, abouts, { calls: true }),
      this.shareRoots.chatFiles(chat.id),
    ]);
    const used: ChatUsed = {
      roots: [...roots.keys()],
      listed,
      looks: sources.length ? await this.chatUses.sources(chat, sources, abouts, { records: true }) : [],
      accounts: [...called.keys()],
    };
    if (!used.roots.length && !used.looks.length && !used.accounts.length) return SHARED_NOTHING;

    const [members, people] = await Promise.all([this.members(workspaceId), this.shareRoots.peopleFiles(workspaceId, '')]);
    const teamRoots = new Set(all.map((team) => team.rootId));
    const hiddenOf = new Map<string, PersonHidden>();
    const hidden = (member: Member): PersonHidden => {
      let found = hiddenOf.get(member.userId);
      if (!found) {
        const access = member.manager
          ? { all: true, roots: new Set<string>() }
          : { all: false, roots: new Set(all.filter((team) => member.teamIds.has(team.id)).map((team) => team.rootId)) };
        const reader = namingChatFiles(withMyFiles(readerFor(all, access), { own: member.ownRoot, names: people.names }), files?.rootId ?? null);
        found = hiddenFrom(
          used,
          {
            roots: reader,
            sources: sourceReaderFor(sources, member.teamIds),
            plugins: pluginReaderFor(accounts, { userId: member.userId, manager: member.manager, teamIds: member.teamIds }),
          },
          (rootId) => (teamRoots.has(rootId) ? `/${reader.nameOf(rootId)}` : reader.nameOf(rootId)),
        );
        hiddenOf.set(member.userId, found);
      }
      return found;
    };
    return shareCheckOf(
      [...asked.values()].map(({ team, tasks }) =>
        teamShare(
          { teamId: team.id, name: team.name, tasks },
          // Everyone who will open the team's folder: its members (everyone, for General) and the owners and admins.
          members.filter((member) => member.manager || team.general || member.teamIds.has(team.id)).map(hidden),
        ),
      ),
    );
  }

  /** The workspace's teams and their folders, General marked. */
  private async teams(workspaceId: string): Promise<TeamRow[]> {
    const rows: Array<{ id: string; name: string; key: string; root_id: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT "id", "name", "key", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1 ORDER BY lower("name"), "id"`,
      [workspaceId],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, key: row.key, rootId: row.root_id, general: row.is_general }));
  }

  /** The call's teams with how many of its tasks go in each, in the order it first names them. A team that isn't one: 400. */
  private tasksByTeam(all: readonly TeamRow[], teams: readonly string[]): Map<string, { team: TeamRow; tasks: number }> {
    const found = new Map<string, { team: TeamRow; tasks: number }>();
    for (const given of teams) {
      const wanted = given.trim().replace(/^\/+|\/+$/g, '');
      const team = all.find((candidate) => candidate.id === wanted || folderKey(candidate.name) === folderKey(wanted) || candidate.key.toLowerCase() === wanted.toLowerCase());
      if (!team) throw invalid(`No team "${given}" in this workspace.`);
      const known = found.get(team.id);
      found.set(team.id, { team, tasks: (known?.tasks ?? 0) + 1 });
    }
    return found;
  }

  /** Every member of the workspace, with their teams (General included) and their My files. */
  private async members(workspaceId: string): Promise<Member[]> {
    const rows: Array<{ user_id: string; role: string; team_ids: string[] | null; own_root: string | null }> = await this.dataSource.query(
      `SELECT wm."user_id", wm."role",
         ARRAY(SELECT t."id"::text FROM "teams" t WHERE t."workspace_id" = wm."workspace_id"
               AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = wm."user_id"))) AS "team_ids",
         (SELECT pr."root_id"::text FROM "person_roots" pr WHERE pr."workspace_id" = wm."workspace_id" AND pr."user_id" = wm."user_id") AS "own_root"
       FROM "workspace_members" wm WHERE wm."workspace_id" = $1`,
      [workspaceId],
    );
    return rows.map((row) => ({
      userId: row.user_id,
      manager: primaryRole(row.role) !== 'member',
      teamIds: new Set(row.team_ids ?? []),
      ownRoot: row.own_root,
    }));
  }
}

/** None of them reads the chat, so its own files are a folder they can't open, named as the chat's. */
function namingChatFiles(reader: Reader, chatRoot: string | null): Reader {
  if (!chatRoot) return reader;
  return { ...reader, nameOf: (rootId) => (rootId === chatRoot ? "this chat's files" : reader.nameOf(rootId)) };
}
