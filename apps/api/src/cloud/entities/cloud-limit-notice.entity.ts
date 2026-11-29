import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

/**
 * A plan limit Otterflo Cloud said this server reached (`usage.limit` `reached`), for the Inbox's
 * `cloud_limit` items (contracts/cloud-services.md, "The Inbox at a plan limit"). One per service,
 * meter and period: a limit reached again after it resets is another item.
 */
@Entity({ name: 'cloud_limit_notices' })
@Unique('uq_cloud_limit_notices_service_meter_resets_at', ['service', 'meter', 'resetsAt'])
export class CloudLimitNotice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** `plugins`, `models`, `github` or `storage`. */
  @Column({ type: 'text' })
  service: string;

  /** The cloud's meter, such as `calls` or `cost_micros`. */
  @Column({ type: 'text' })
  meter: string;

  @Column({ type: 'timestamptz' })
  resetsAt: Date;

  @Index('idx_cloud_limit_notices_created_at')
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
