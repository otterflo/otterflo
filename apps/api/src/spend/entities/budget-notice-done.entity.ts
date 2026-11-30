import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { BudgetNotice } from './budget-notice.entity.js';

/** One person marked a budget's Inbox item done. */
@Entity({ name: 'budget_notice_done' })
export class BudgetNoticeDone {
  @PrimaryColumn({ type: 'uuid' })
  noticeId: string;
  @ManyToOne(() => BudgetNotice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notice_id' })
  notice?: Relation<BudgetNotice>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  doneAt: Date;
}
