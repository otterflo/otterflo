import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { SkillScope } from '../lib/skill-types.js';

export const SKILL_IMPORT_STATUSES = ['running', 'done', 'failed'] as const;
export type SkillImportStatus = (typeof SKILL_IMPORT_STATUSES)[number];

/** An import from GitHub or an upload, and what came of it (contracts/skills.md, "Imports"). Kept 90 days. */
@Entity({ name: 'skill_imports' })
@Check(`"status" IN (${SKILL_IMPORT_STATUSES.map((status) => `'${status}'`).join(', ')})`)
@Index(['workspaceId', 'createdAt'])
export class SkillImport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  userId: string;

  /** `{ github: { repo, path, ref } }` or `{ upload: { fileName } }`. */
  @Column({ type: 'jsonb' })
  from: Record<string, unknown>;

  @Column({ type: 'text' })
  scope: SkillScope;

  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;

  @Column({ type: 'text' })
  status: SkillImportStatus;

  /** The skills it made, by id. */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  skills: string[];

  @Column({ type: 'integer', default: 0 })
  held: number;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  errors: string[];

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
