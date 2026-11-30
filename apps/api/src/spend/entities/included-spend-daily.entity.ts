import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** The whole deployment's spend on included models in a day, against its daily cap (contracts/spend.md, "Included AI"). */
@Entity({ name: 'included_spend_daily' })
export class IncludedSpendDaily {
  /** UTC. */
  @PrimaryColumn({ type: 'date' })
  day: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
