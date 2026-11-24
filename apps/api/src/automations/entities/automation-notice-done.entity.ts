import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { AutomationNotice } from './automation-notice.entity.js';

/** One person marked an `automation_paused` Inbox item done. */
@Entity({ name: 'automation_notice_done' })
export class AutomationNoticeDone {
  @PrimaryColumn({ type: 'uuid' })
  noticeId: string;
  @ManyToOne(() => AutomationNotice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notice_id' })
  notice?: Relation<AutomationNotice>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  doneAt: Date;
}
