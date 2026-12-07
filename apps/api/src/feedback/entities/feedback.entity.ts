import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { FEEDBACK_KINDS, type FeedbackKind, SCREENSHOT_TYPES, type ScreenshotType } from '../lib/feedback-input.js';

/**
 * What a person sent from the Help menu on hosted Otterflo (contracts/product-api.md, "Feedback (hosted)"). Private:
 * no route reads it back, workspace owners included; the deployment's inbox gets it by email. Deleting the account
 * deletes it; deleting the workspace keeps it, with no workspace.
 */
@Entity({ name: 'feedback' })
@Check(`"kind" IN (${FEEDBACK_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
@Check(`"screenshot_type" IS NULL OR "screenshot_type" IN (${SCREENSHOT_TYPES.map((type) => `'${type}'`).join(', ')})`)
@Index(['userId', 'createdAt'])
export class Feedback {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  kind: FeedbackKind;

  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;
  @ManyToOne(() => Workspace, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  message: string;

  /** The app's path the person was on, without its query string. */
  @Column({ type: 'text', nullable: true })
  page: string | null;

  @Column({ type: 'text', nullable: true })
  appVersion: string | null;

  /** The picture the person chose to attach, as sent (at most 5 MiB). */
  @Column({ type: 'bytea', nullable: true })
  screenshot: Buffer | null;

  @Column({ type: 'text', nullable: true })
  screenshotType: ScreenshotType | null;

  /** The web app's recent errors, when the person chose to send them. */
  @Column({ type: 'text', nullable: true })
  consoleNote: string | null;

  /** When it went to the inbox; null while it hasn't (no inbox set, or sending failed). */
  @Column({ type: 'timestamptz', nullable: true })
  emailedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
