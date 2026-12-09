import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { TEAM_COLORS, type TeamColor } from '../lib/team-colors.js';
import type { TeamIcon } from '../lib/team-icons.js';

/**
 * Better Auth `team` (organization plugin, teams enabled), plus the team's folder:
 * every team owns one share root in the storage service (`rootId`).
 */
@Entity({ name: 'teams' })
@Check(`"color" IN (${TEAM_COLORS.map((color) => `'${color}'`).join(', ')})`)
@Check(`"key" ~ '^[A-Z]{2,5}$'`)
// Icon names are checked by the API (team-icons.ts), so adding one needs no migration.
@Check(`"icon" ~ '^[a-z][a-z0-9-]*$'`)
@Unique(['workspaceId', 'key'])
// Team names are folder names, unique in a workspace regardless of case (created in the migration).
@Index('uq_teams_workspace_id_lower_name', { synchronize: false })
// One General team per workspace (created in the migration).
@Index('uq_teams_workspace_id_general', { synchronize: false })
export class Team {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  name: string;

  /** Better Auth's member counter (used for team size limits; Otterflo sets none). */
  @Column({ type: 'integer', default: 0 })
  memberCount: number;

  @Column({ type: 'text', default: 'indigo' })
  color: TeamColor;

  /** What the team's square shows: `home`, `megaphone`, … (team-icons.ts). */
  @Column({ type: 'text', default: 'people' })
  icon: TeamIcon;

  /**
   * The teamspace's own icon (contracts/icons-and-design-links.md, "Teamspaces"): an emoji,
   * `icon:<name>:<color>` or `upload:<id>`; null for the default, the team color square with its
   * initial. Set by anyone who can open the teamspace, never by an agent.
   */
  @Column({ type: 'text', nullable: true })
  customIcon: string | null;

  /** The team's share root in the storage service. */
  @Column({ type: 'uuid', unique: true })
  rootId: string;

  /** The General team, which every member of the workspace belongs to. */
  @Column({ type: 'boolean', default: false })
  isGeneral: boolean;

  /** The prefix of the team's task IDs (MKT in MKT-12): 2–5 uppercase letters, unique in the workspace. */
  @Column({ type: 'text' })
  key: string;

  /** The last task number given out; the next task is MKT-<taskCounter + 1>. */
  @Column({ type: 'integer', default: 0 })
  taskCounter: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;
}
