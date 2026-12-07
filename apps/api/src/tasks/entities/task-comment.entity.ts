import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** A comment on a task. Comments live here, not in the task file. */
@Entity({ name: 'task_comments' })
@Index(['workspaceId', 'taskId', 'createdAt'])
export class TaskComment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The task's readable ID, "MKT-12", which stays the same when its file moves. */
  @Column({ type: 'text' })
  taskId: string;

  @Column({ type: 'text' })
  content: string;

  /** The author's display name when the comment was written. */
  @Column({ type: 'text' })
  authorName: string;

  /** Set when an agent wrote the comment for the person. */
  @Column({ type: 'jsonb', nullable: true })
  authorAgent: { id: string; name: string } | null;

  /**
   * The run whose token wrote it (contracts/tasks-api.md, "Shapes"), so screens can say which run
   * started its agent. Null for people's, API keys', connected agents' and older comments.
   */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'uuid', nullable: true })
  authorUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_user_id' })
  author?: Relation<User>;
}
