import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { type Effort, effortCheck } from '../../runs/lib/effort.js';
import { User } from './user.entity.js';

/** A person's account settings (contracts/product-api.md, "Settings · Account"). No row: every default. */
@Entity({ name: 'user_settings' })
@Check(effortCheck('default_effort', true))
export class UserSettings {
  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** "Suggest me to colleagues on my domain": onboarding's People step lists them (contracts/onboarding.md). */
  @Column({ type: 'boolean', default: true })
  suggestToColleagues: boolean;

  /**
   * The effort of their runs whose start and chat name none, in every workspace
   * (contracts/model-routing.md, "Effort"). Null: the workspace's default.
   */
  @Column({ type: 'text', nullable: true })
  defaultEffort: Effort | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
