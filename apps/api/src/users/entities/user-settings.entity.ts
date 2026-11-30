import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from './user.entity.js';

/** A person's account settings (contracts/product-api.md, "Settings · Account"). No row: every default. */
@Entity({ name: 'user_settings' })
export class UserSettings {
  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** "Suggest me to colleagues on my domain": onboarding's People step lists them (contracts/onboarding.md). */
  @Column({ type: 'boolean', default: true })
  suggestToColleagues: boolean;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
