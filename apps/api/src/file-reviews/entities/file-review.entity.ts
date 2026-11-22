import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

export const REVIEW_DECISIONS = ['kept', 'rewound'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/**
 * What one person did with an agent's changes to a file: kept them, or rewound them. One row per
 * person and file, for the newest version they reviewed, so review state follows the person
 * across browsers and devices. The file itself lives in the storage service.
 */
@Entity({ name: 'file_reviews' })
@Check(`"decision" IN (${REVIEW_DECISIONS.map((decision) => `'${decision}'`).join(', ')})`)
@Check(`"version" >= 1`)
export class FileReview {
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

  /** The file, in the storage service. */
  @PrimaryColumn({ type: 'uuid' })
  nodeId: string;

  /** The newest version the person reviewed: it and every version before it are reviewed. */
  @Column({ type: 'integer' })
  version: number;

  @Column({ type: 'text' })
  decision: ReviewDecision;

  /** The agent whose changes these were, as the client saw them on the versions. */
  @Column({ type: 'jsonb', nullable: true })
  agent: { id: string; name: string } | null;

  /** For `rewound`: the version the file went back to. */
  @Column({ type: 'integer', nullable: true })
  rewoundTo: number | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  decidedAt: Date;
}
