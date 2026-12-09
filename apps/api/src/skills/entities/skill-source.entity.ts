import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { SKILL_SOURCE_KINDS, type SkillSourceKind } from '../lib/skill-types.js';
import type { ScanFinding, ScanStatus } from '../lib/skill-scan.js';

/** Where an imported skill came from. */
export interface ImportedFrom {
  kind: 'github' | 'upload';
  repo?: string | null;
  path?: string | null;
  ref?: string | null;
  sha?: string | null;
  fileName?: string | null;
  url?: string | null;
}

/** The scan of a skill's version. */
export interface SkillScanRow {
  status: ScanStatus;
  findings: ScanFinding[];
  version: number;
  /** A hash of what was scanned: the SKILL.md's version and every text file's. */
  key: string;
  at: string;
}

/**
 * Where a skill came from and its scan (contracts/skills.md, "Discovery and the index"): made by
 * a person, an agent, or imported. Kept 30 days after its skill goes (`goneAt`).
 */
@Entity({ name: 'skill_sources' })
@Check(`"kind" IN (${SKILL_SOURCE_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
@Index(['workspaceId'])
export class SkillSource {
  @PrimaryColumn({ type: 'uuid' })
  skillId: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'text' })
  kind: SkillSourceKind;

  /** `{ userId, name, agent, runId }`. */
  @Column({ type: 'jsonb', nullable: true })
  by: { userId: string | null; name: string; agent: { id: string; name: string } | null; runId?: string | null } | null;

  @Column({ type: 'jsonb', nullable: true })
  importedFrom: ImportedFrom | null;

  @Column({ type: 'timestamptz', nullable: true })
  importedAt: Date | null;

  /** "Copied from Launch email". */
  @Column({ type: 'text', nullable: true })
  copiedFrom: string | null;

  @Column({ type: 'jsonb', nullable: true })
  scan: SkillScanRow | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  goneAt: Date | null;
}
