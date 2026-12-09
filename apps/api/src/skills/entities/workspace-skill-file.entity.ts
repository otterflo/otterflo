import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * The workspace's own skills' files and their versions (contracts/skills.md, "The workspace's
 * skills"): storage has no files above the team folders, so Otterflo keeps them, as it keeps the
 * workspace's instructions. Each save of a file is a new row; a file deleted is a row with
 * `deleted`. A skill's SKILL.md versions are its versions.
 */
@Entity({ name: 'workspace_skill_files' })
@Index(['skillId', 'path', 'version'], { unique: true })
@Index(['workspaceId'])
export class WorkspaceSkillFile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  skillId: string;

  /** Its path in the skill's folder: `SKILL.md`, `agenda.md`. */
  @Column({ type: 'text' })
  path: string;

  @Column({ type: 'integer' })
  version: number;

  @Column({ type: 'bytea' })
  content: Buffer;

  @Column({ type: 'boolean', default: false })
  deleted: boolean;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'integer', nullable: true })
  restoredFrom: number | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ type: 'jsonb', nullable: true })
  createdBy: { userId: string | null; name: string; agent: { id: string; name: string } | null } | null;
}
