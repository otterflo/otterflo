import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { Chat } from '../../chats/entities/chat.entity.js';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { PausedReason } from '../lib/routine-types.js';
import type { ChangedBy, RoutineFields, VersionField, VersionKind } from '../lib/routine-versions.js';
import { Routine } from './routine.entity.js';

/**
 * One change to a routine (contracts/routines.md, "Changes"): who made it, and what the fields it
 * changed said before and after. Written with the change, by lib/routine-versions.ts alone. Never a
 * webhook's secret, its id or its address. `kind` and `fields` are held in code, so they can grow.
 */
@Entity({ name: 'routine_versions' })
@Unique(['routineId', 'version'])
// A workspace's changes, newest first.
@Index(['workspaceId', 'createdAt', 'id'])
// What was asked in a chat; and a chat that goes looks its rows up here.
@Index('idx_routine_versions_chat_id_created_at', ['chatId', 'createdAt'], { where: '"chat_id" IS NOT NULL' })
export class RoutineVersion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  routineId: string;
  @ManyToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine?: Relation<Routine>;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The team folder it was in after the change: who can't open that folder never sees the change. */
  @Column({ type: 'uuid' })
  teamId: string;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** 1, 2, 3 per routine. */
  @Column({ type: 'integer' })
  version: number;

  @Column({ type: 'text' })
  kind: VersionKind;

  /** Why it was paused; null for every other kind. */
  @Column({ type: 'text', nullable: true })
  reason: PausedReason | null;

  /** Null: Otterflo itself. */
  @Column({ type: 'uuid', nullable: true })
  changedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'changed_by' })
  changer?: Relation<User>;

  /** The agent that did it for them. */
  @Column({ type: 'jsonb', nullable: true })
  agent: ChangedBy['agent'];

  /** That agent's run. Runs keep no foreign key to routines, and routines none to runs. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** The chat it was asked in. */
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The fields that changed, by PATCH's names. */
  @Column({ type: 'text', array: true })
  fields: VersionField[];

  /** Those fields before it, in the shape PATCH takes. */
  @Column({ type: 'jsonb', nullable: true })
  before: Partial<RoutineFields> | null;

  @Column({ type: 'jsonb', nullable: true })
  after: Partial<RoutineFields> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
