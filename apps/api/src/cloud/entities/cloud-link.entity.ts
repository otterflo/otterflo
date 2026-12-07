import { Check, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

export const KEY_SOURCES = ['link', 'pasted', 'environment', 'service'] as const;
export type KeySource = (typeof KEY_SOURCES)[number];
export const LINK_STATUSES = ['linked', 'key_refused', 'revoked', 'unreachable', 'upgrade_required'] as const;
export type CloudLinkStatus = (typeof LINK_STATUSES)[number];

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/** A service's switch on the server and whether the account approved it for the key. */
export type LinkServices = Partial<Record<'plugins' | 'models' | 'github' | 'storage', { on: boolean; approved: boolean }>>;

/** A plan limit the cloud told of (`usage.limit`), for the banners. */
export interface LinkLimit {
  service: string;
  meter: string;
  state: 'warning' | 'reached';
  resetsAt: string;
  /** The plan the cloud said it is on (`billing`, `alpha`, `development`), which picks the words; kept here only. */
  mode?: string;
}

/**
 * The server's link to Otterflo Cloud (contracts/cloud-services.md, "What is stored on the
 * server"): one row while linked (`id` is always 1). The instance key is sealed with the secrets'
 * crypto (additional data `cloud-key:<serverId>`); a key from the environment or hosted's service
 * token is never stored, and their row keeps only the instance, its status and the events cursor.
 */
@Entity({ name: 'cloud_links' })
@Check('chk_cloud_links_one_row', '"id" = 1')
@Check('chk_cloud_links_key_source', among('key_source', KEY_SOURCES))
@Check('chk_cloud_links_status', among('status', LINK_STATUSES))
export class CloudLink {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  @Column({ type: 'text' })
  instanceId: string;

  @Column({ type: 'text', nullable: true })
  keySealed: string | null;

  /** `key_last4`, as its migration made it and every query reads it (the naming strategy would say `key_last_4`). */
  @Column({ name: 'key_last4', type: 'text', nullable: true })
  keyLast4: string | null;

  @Column({ type: 'text' })
  keySource: KeySource;

  /** The server's name at the cloud. */
  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', nullable: true })
  accountName: string | null;

  @Column({ type: 'text', nullable: true })
  planName: string | null;

  /** The account's plan's id (`GET /v1/instance`'s `plan.id`: free, pro, team, business, enterprise, alpha, development). */
  @Column({ type: 'text', nullable: true })
  planId: string | null;

  /** The account's plan's features (contracts/plans-and-billing.md, `Feature`). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  planFeatures: string[];

  @Column({ type: 'jsonb', default: () => "'{}'" })
  services: LinkServices;

  @Column({ type: 'uuid', nullable: true })
  linkedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'linked_by' })
  linker?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  linkedAt: Date | null;

  @Column({ type: 'text', default: 'linked' })
  status: CloudLinkStatus;

  /** When `status` last changed: "Unlinked … on Nov 28", "Can't reach Otterflo Cloud since 10:42". */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  statusAt: Date;

  @Column({ type: 'text', nullable: true })
  statusReason: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  checkedAt: Date | null;

  /** `next` of the last events read and handled (contracts/cloud-services.md, "Events from the cloud"). */
  @Column({ type: 'bigint', default: 0 })
  eventsCursor: string;

  @Column({ type: 'text', nullable: true })
  eventsSecretSealed: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  limits: LinkLimit[];

  /** The storage service's last ask for credentials: storage is in use while it is recent. */
  @Column({ type: 'timestamptz', nullable: true })
  storageUsedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
