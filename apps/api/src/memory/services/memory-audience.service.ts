import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import type { MemoryScope } from '../lib/memory-scope.js';

/** Who can open what in a workspace, now: the audience rule's facts (contracts/memory.md, "The audience rule"). */
export interface AccessSnapshot {
  workspaceId: string;
  /** Every member, with their role. */
  members: ReadonlyMap<string, 'owner' | 'admin' | 'member'>;
  /** Team folders' roots: General's opens to everyone, the others to their members and the owners and admins. */
  teamRoots: ReadonlyMap<string, { teamId: string; general: boolean; members: ReadonlySet<string> }>;
  /** Person roots: each opens to its person alone, owners included never. */
  personRoots: ReadonlyMap<string, string>;
  /** Chats' own files roots: open to the chat's readers. */
  chatRoots: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Whether a person can open a share root, in a snapshot. Unknown roots open to nobody (it fails closed). */
export function canOpenIn(snapshot: AccessSnapshot, userId: string, rootId: string): boolean {
  const role = snapshot.members.get(userId);
  if (!role) return false;
  const team = snapshot.teamRoots.get(rootId);
  if (team) return team.general || role !== 'member' || team.members.has(userId);
  const person = snapshot.personRoots.get(rootId);
  if (person) return person === userId;
  return snapshot.chatRoots.get(rootId)?.has(userId) ?? false;
}

/** Who can open a scope's file: the workspace's, every member; a teamspace's or project's, who opens its folder; a person's, them. */
export function audienceOf(snapshot: AccessSnapshot, target: { scope: MemoryScope; rootId: string | null; userId: string | null }): string[] {
  const members = [...snapshot.members.keys()];
  if (target.scope === 'workspace') return members;
  if (target.scope === 'personal') return target.userId && snapshot.members.has(target.userId) ? [target.userId] : [];
  return target.rootId ? members.filter((userId) => canOpenIn(snapshot, userId, target.rootId!)) : [];
}

/** Reads the facts the audience rule needs, in one go. */
@Injectable()
export class MemoryAudienceService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async snapshot(workspaceId: string, chatRoots: readonly string[] = []): Promise<AccessSnapshot> {
    if (!isUuid(workspaceId)) return { workspaceId, members: new Map(), teamRoots: new Map(), personRoots: new Map(), chatRoots: new Map() };
    const [members, teams, teamMembers, people] = await Promise.all([
      this.db.query(`SELECT "user_id", "role" FROM "workspace_members" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ user_id: string; role: string }>>,
      this.db.query(`SELECT "id", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ id: string; root_id: string; is_general: boolean }>>,
      this.db.query(`SELECT tm."team_id", tm."user_id" FROM "team_members" tm JOIN "teams" t ON t."id" = tm."team_id" WHERE t."workspace_id" = $1`, [workspaceId]) as Promise<
        Array<{ team_id: string; user_id: string }>
      >,
      this.db.query(`SELECT "root_id", "user_id" FROM "person_roots" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ root_id: string; user_id: string }>>,
    ]);
    const byTeam = new Map<string, Set<string>>();
    for (const row of teamMembers) byTeam.set(row.team_id, (byTeam.get(row.team_id) ?? new Set()).add(row.user_id));
    const chats = new Map<string, Set<string>>();
    const wanted = chatRoots.filter(isUuid);
    if (wanted.length) {
      const rows: Array<{ files_root_id: string; reader: string }> = await this.db.query(
        `SELECT c."files_root_id", c."created_by" AS "reader" FROM "chats" c WHERE c."workspace_id" = $1 AND c."files_root_id" = ANY($2::uuid[])
         UNION SELECT c."files_root_id", cm."user_id" FROM "chats" c JOIN "chat_members" cm ON cm."chat_id" = c."id" WHERE c."workspace_id" = $1 AND c."files_root_id" = ANY($2::uuid[])`,
        [workspaceId, wanted],
      );
      for (const row of rows) chats.set(row.files_root_id, (chats.get(row.files_root_id) ?? new Set()).add(row.reader));
    }
    return {
      workspaceId,
      members: new Map(members.map((row) => [row.user_id, primaryRole(row.role)])),
      teamRoots: new Map(teams.map((team) => [team.root_id, { teamId: team.id, general: team.is_general, members: byTeam.get(team.id) ?? new Set() }])),
      personRoots: new Map(people.map((row) => [row.root_id, row.user_id])),
      chatRoots: chats,
    };
  }

  /** A chat's readers now: its creator and members (contracts/chat-sharing.md). */
  async chatReaders(chatId: string): Promise<string[]> {
    if (!isUuid(chatId)) return [];
    const rows: Array<{ user_id: string }> = await this.db.query(
      `SELECT c."created_by" AS "user_id" FROM "chats" c WHERE c."id" = $1 UNION SELECT "user_id" FROM "chat_members" WHERE "chat_id" = $1`,
      [chatId],
    );
    return rows.map((row) => row.user_id).filter(Boolean);
  }
}
