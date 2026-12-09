import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { SKILL_MODES, type SkillMode } from '../lib/skill-types.js';

/** The workspace's skills switches (Settings › Skills). A missing row is the defaults: all on, `auto`. */
@Entity({ name: 'skill_settings' })
@Check(`"mode" IN (${SKILL_MODES.map((mode) => `'${mode}'`).join(', ')})`)
export class SkillSettingsRow {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Agents can make and improve skills: save_skill is offered. */
  @Column({ type: 'boolean', default: true })
  agentsSave: boolean;

  /** Agents may offer to save a chat as a skill. */
  @Column({ type: 'boolean', default: true })
  offerToSave: boolean;

  @Column({ type: 'boolean', default: true })
  importGithub: boolean;

  @Column({ type: 'boolean', default: true })
  importUpload: boolean;

  /** When agents change the workspace's own skills: save it, or ask first. */
  @Column({ type: 'text', default: 'auto' })
  mode: SkillMode;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}

/** A teamspace's mode for agents' changes to its skills (its projects follow it). A missing row is `auto`. */
@Entity({ name: 'team_skill_settings' })
@Check(`"mode" IN (${SKILL_MODES.map((mode) => `'${mode}'`).join(', ')})`)
@Index(['workspaceId'])
export class TeamSkillSettingsRow {
  @PrimaryColumn({ type: 'uuid' })
  teamId: string;
  @OneToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  mode: SkillMode;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}

/** Which workspaces the skills index has read in full, and with which SKILLS_INDEX_VERSION. */
@Entity({ name: 'skill_index_workspaces' })
export class SkillIndexWorkspace {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'integer' })
  version: number;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  indexedAt: Date;
}
