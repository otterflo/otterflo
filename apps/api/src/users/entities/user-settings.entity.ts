import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { type Effort, effortCheck } from '../../runs/lib/effort.js';
import { type View, VIEWS } from '../lib/view.js';
import { User } from './user.entity.js';

/** A person's account settings (contracts/product-api.md, "Settings · Account"). No row: every default. */
@Entity({ name: 'user_settings' })
@Check(effortCheck('default_effort', true))
@Check(`"view" IS NULL OR "view" IN (${VIEWS.map((view) => `'${view}'`).join(', ')})`)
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

  /** `detailed` while they have "More detail" on in the web app. Null: never chosen, so `simple`. */
  @Column({ type: 'text', nullable: true })
  view: View | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
