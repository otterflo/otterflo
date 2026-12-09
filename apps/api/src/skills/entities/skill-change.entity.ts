import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { SkillScope } from '../lib/skill-types.js';

export const SKILL_CHANGE_KINDS = ['made', 'improved', 'imported', 'deleted'] as const;
export type SkillChangeKind = (typeof SKILL_CHANGE_KINDS)[number];

/**
 * - `saved`: made at once (a line with Undo, Recently changed);
 * - `saved_for_person`: the audience rule kept it in its person's Private;
 * - `pending`: Ask first's card, or a run that read the outside world (R7), waiting for a person;
 * - `added`, `dismissed`, `expired`: what became of a card; `undone`: a save someone undid.
 */
export const SKILL_CHANGE_STATUSES = ['saved', 'saved_for_person', 'pending', 'added', 'dismissed', 'expired', 'undone'] as const;
export type SkillChangeStatus = (typeof SKILL_CHANGE_STATUSES)[number];

/**
 * What a change holds besides its row: for a card, what save_skill was called with and the
 * SKILL.md before and after (the card's diff); for a save, the other files it changed with their
 * versions before, so Undo puts them back too.
 */
export interface SkillChangeDetail {
  input?: Record<string, unknown>;
  before?: string | null;
  after?: string;
  files?: Array<{ path: string; nodeId: string | null; before: number | null }>;
}

/**
 * Agents' and imports' changes to skills (contracts/skills.md, "Guardrails", "Ask first", "In
 * chats and tasks"): the chat lines ("Saved a skill: Launch email · Undo"), the Guide's Recently
 * changed, and Ask first's `skill_change` cards. Kept 90 days.
 */
@Entity({ name: 'skill_changes' })
@Check(`"kind" IN (${SKILL_CHANGE_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
@Check(`"status" IN (${SKILL_CHANGE_STATUSES.map((status) => `'${status}'`).join(', ')})`)
@Index(['workspaceId', 'createdAt'])
@Index(['chatId'])
@Index(['taskId'])
@Index(['skillId'])
export class SkillChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The skill, once it exists (null for a card that would make one). */
  @Column({ type: 'uuid', nullable: true })
  skillId: string | null;

  @Column({ type: 'text' })
  kind: SkillChangeKind;

  @Column({ type: 'text' })
  status: SkillChangeStatus;

  /** Where it went, or would go. */
  @Column({ type: 'text' })
  scope: SkillScope;

  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;

  /** The skill's title and name when the change was made, so a line reads after it goes. */
  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'text', nullable: true })
  name: string | null;

  /** The audience rule's: where it would have gone, `{ scope, teamId, projectId }`. */
  @Column({ type: 'jsonb', nullable: true })
  shareTo: { scope: SkillScope; teamId: string | null; projectId: string | null } | null;

  /** The SKILL.md's version before (Undo restores it), and after. Null before: it was new. */
  @Column({ type: 'integer', nullable: true })
  previousVersion: number | null;

  @Column({ type: 'integer', nullable: true })
  version: number | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  /** `{ userId, name, agent }`: the agent for its person, or the person who imported it. */
  @Column({ type: 'jsonb', nullable: true })
  by: { userId: string | null; name: string; agent: { id: string; name: string } | null } | null;

  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;

  /** The task's id (FERN-4) whose run made it. */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  detail: SkillChangeDetail | null;

  /** Why a card asks: `ask_first`, or `outside` (the run read the outside world). */
  @Column({ type: 'text', nullable: true })
  asks: string | null;

  @Column({ type: 'uuid', nullable: true })
  approvalId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  decidedBy: { userId: string; name: string } | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
