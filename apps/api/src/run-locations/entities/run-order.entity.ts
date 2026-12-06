import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { OrderPlace, WhenAway, WhenItCosts } from '../lib/places.js';

/**
 * A person's run order in one workspace (contracts/run-locations.md, "A person's run order"): the
 * places their runs with `where: "auto"` try, in order, and what a fallback that costs and a
 * working run whose place went away do. No row: the workspace's `defaultOrder` with the defaults.
 */
@Entity({ name: 'run_orders' })
@Check('chk_run_orders_when_it_costs', `"when_it_costs" IN ('wait', 'ask', 'allow')`)
@Check('chk_run_orders_when_away', `"when_away" IN ('move', 'ask', 'wait')`)
@Check('chk_run_orders_move_after_seconds', `"move_after_seconds" BETWEEN 60 AND 1800`)
export class RunOrder {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** 1 to 5 places, each `{ where }`, no repeats. */
  @Column({ type: 'jsonb' })
  places: OrderPlace[];

  @Column({ type: 'text', default: 'wait' })
  whenItCosts: WhenItCosts;

  @Column({ type: 'text', default: 'move' })
  whenAway: WhenAway;

  @Column({ type: 'int', default: 120 })
  moveAfterSeconds: number;

  /** "Agents my runs start may use my plan": off by default (contracts/run-locations.md, "Agents a run starts on your plan"). */
  @Column({ type: 'boolean', default: false })
  helpersOnMyPlan: boolean;

  /**
   * The person's own places (`mac:<id>`, `server:<id>`) the order has seen: one set up since joins
   * the order once ("Adding a place adds it to the order"); one the person took out stays out.
   */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  known: string[];

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
