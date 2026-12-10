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
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { type Effort, effortCheck } from '../../runs/lib/effort.js';

/** A chat. Only the person who started it sees it. */
@Entity({ name: 'chats' })
@Index(['workspaceId', 'createdBy', 'updatedAt'])
// One chat per files root (migration 1796090000000-ChatFiles).
@Index('IDX_chats_files_root_id', ['filesRootId'], { unique: true, where: '"files_root_id" IS NOT NULL' })
@Check(effortCheck('effort', true))
export class Chat {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Null until set; the UI shows "New chat". */
  @Column({ type: 'text', nullable: true })
  title: string | null;

  /**
   * The agent that answers in this chat: the last one a message named. Null: the workspace's
   * default agent, if it has one.
   */
  @Column({ type: 'text', nullable: true })
  agentId: string | null;

  /**
   * The effort the last message that named one picked (contracts/model-routing.md, "Effort"): the
   * chat's later runs keep it. Null: the person's default, else the workspace's.
   */
  @Column({ type: 'text', nullable: true })
  effort: Effort | null;

  /**
   * The chat's focus (contracts/product-api.md, "A chat's focus"): the folder node of a team folder
   * or a project (a folder with project.md) in the storage service, so it follows the folder when it
   * moves. Its runs work from that folder, with its context. Null: the whole workspace. A focus that
   * is gone, or out of a reader's reach, reads as none; the id stays until someone changes it.
   */
  @Column({ type: 'uuid', nullable: true })
  focusId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** Moves forward with every message. */
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /**
   * The private share root of the chat's own files (pasted and dropped ones), made with the first
   * one; null until then (contracts/product-api.md, "Pasting and dropping files into a message").
   */
  @Column({ type: 'uuid', nullable: true })
  filesRootId: string | null;

  /**
   * When a deleted chat's files root was archived in storage. Null until then: the deleted-chats
   * sweep (ChatSweepService) tries again while it is null.
   */
  @Column({ type: 'timestamptz', nullable: true })
  filesArchivedAt: Date | null;

  @Column({ type: 'uuid' })
  createdBy: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User>;

  /**
   * When the chat was deleted for everyone (contracts/product-api.md, "Pin, archive and delete"):
   * every route, list and search leaves it out from then on. The row stays, with its messages and
   * runs, because its runs' spend still counts. Null while the chat lasts.
   */
  @Column({ type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  /** Who deleted it: its creator, or an owner or admin. Null while it lasts, or once that person is deleted. */
  @Column({ type: 'uuid', nullable: true })
  deletedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'deleted_by' })
  deleter?: Relation<User>;
}
