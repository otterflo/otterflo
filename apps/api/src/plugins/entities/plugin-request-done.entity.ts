import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { PluginRequest } from './plugin-request.entity.js';

/** One owner or admin marked a `plugin_request` Inbox item done, for themselves. */
@Entity({ name: 'plugin_request_dones' })
export class PluginRequestDone {
  @PrimaryColumn({ type: 'uuid' })
  requestId: string;
  @ManyToOne(() => PluginRequest, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'request_id' })
  request?: Relation<PluginRequest>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  doneAt: Date;
}
