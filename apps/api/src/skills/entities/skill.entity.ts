import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { IndexedSkillFile, SkillScope } from '../lib/skill-types.js';
import { SKILL_SCOPES } from '../lib/skill-types.js';

/** Who last changed a skill's SKILL.md, as its version says. */
export interface SkillAuthorRow {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
}

/**
 * One skill: a folder holding a SKILL.md (contracts/skills.md, "Discovery and the index").
 * Derived from the files, and from the workspace's own store for its skills, rebuilt at will like
 * the task index. `id` is the folder's node id, so a skill keeps it across renames and moves; a
 * workspace skill's is its own.
 */
@Entity({ name: 'skills' })
@Check(`"scope" IN (${SKILL_SCOPES.map((scope) => `'${scope}'`).join(', ')})`)
@Index(['workspaceId', 'scope'])
@Index(['workspaceId', 'rootId'])
// A GIN index on `tsv`, made by the migration: TypeORM can't describe it, so it leaves it alone.
@Index('ix_skills_tsv', { synchronize: false })
export class Skill {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Its SKILL.md; null for the workspace's own skills. */
  @Column({ type: 'uuid', nullable: true })
  skillNodeId: string | null;

  /** The share root it lives in; null for the workspace's own skills. */
  @Column({ type: 'uuid', nullable: true })
  rootId: string | null;

  @Column({ type: 'text' })
  scope: SkillScope;

  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  /** The project (project_index.id) it is inside, for `project` skills. */
  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;

  /** The person, for `personal` skills. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  /** The folder's workspace path: `/Fernway/Skills/Launch email`. */
  @Column({ type: 'text' })
  path: string;

  @Column({ type: 'text' })
  title: string;

  /** The id agents get. */
  @Column({ type: 'text' })
  name: string;

  /** The `name` as the file has it. */
  @Column({ type: 'text', nullable: true })
  writtenName: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'text', nullable: true })
  whenToUse: string | null;

  /** False for `disable-model-invocation: true`. */
  @Column({ type: 'boolean', default: true })
  listed: boolean;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  frontMatter: Record<string, unknown>;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  droppedKeys: string[];

  /** Its other files, by their path in its folder. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  files: IndexedSkillFile[];

  @Column({ type: 'bigint', default: 0 })
  bytes: string;

  /** Its SKILL.md's version. */
  @Column({ type: 'integer' })
  version: number;

  /** The last change event of any of its files. */
  @Column({ type: 'bigint', nullable: true })
  filesSeq: string | null;

  /** Why it can't be read whole, in words, or null. */
  @Column({ type: 'text', nullable: true })
  problem: string | null;

  /** The title, name, description and `when_to_use`, with search's configuration (`simple`). */
  @Column({ type: 'tsvector' })
  tsv: string;

  @Column({ type: 'bigint', nullable: true })
  eventSeq: string | null;

  @Column({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'jsonb', nullable: true })
  updatedBy: SkillAuthorRow | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  indexedAt: Date;
}
