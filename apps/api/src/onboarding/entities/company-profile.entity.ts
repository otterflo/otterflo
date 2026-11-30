import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { Findings, PageText } from '../lib/onboarding-types.js';

/**
 * What a company's site gave, one row per domain (contracts/onboarding.md, "Company lookup"): the
 * day-long cache of lookups. `pages` (their text, for the company knowledge run) and `logo` (the
 * logo picked, for the avatar) are never returned as they are.
 */
@Entity({ name: 'company_profiles' })
export class CompanyProfile {
  @PrimaryColumn({ type: 'text' })
  domain: string;

  @Column({ type: 'text' })
  website: string;

  @Column({ type: 'jsonb' })
  findings: Findings;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  pages: PageText[];

  @Column({ type: 'bytea', nullable: true })
  logo: Buffer | null;

  @Column({ type: 'text', nullable: true })
  logoMediaType: string | null;

  @Column({ type: 'timestamptz' })
  fetchedAt: Date;
}
