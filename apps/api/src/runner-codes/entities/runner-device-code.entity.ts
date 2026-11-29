import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { DeviceCodeKind, DeviceCodeStatus } from '../lib/device-codes.js';

/**
 * A runner's sign-in code (contracts/run-locations.md, "Signing the runner in: a code"), in the
 * shape of OAuth's device authorization grant: the runner holds `deviceCode`, the person types
 * `userCode` at `<WEB_URL>/runner`. Both are kept as their SHA-256 only, live 10 minutes and
 * work once. The runner and its token are made when the runner fetches the token after an approval.
 */
@Entity({ name: 'runner_device_codes' })
@Check('chk_runner_device_codes_status', `"status" IN ('pending', 'approved', 'denied', 'used')`)
@Check('chk_runner_device_codes_kind', `"kind" IS NULL OR "kind" IN ('server', 'workspace')`)
export class RunnerDeviceCode {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** SHA-256 of `ofdc_…`, in hex. */
  @Column({ type: 'text', unique: true })
  deviceCodeHash: string;

  /** SHA-256 of the 8 letters, without the dash, in hex. */
  @Column({ type: 'text', unique: true })
  userCodeHash: string;

  /** What the runner said it is: its name, system, architecture and version. */
  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text' })
  os: string;

  @Column({ type: 'text' })
  arch: string;

  @Column({ type: 'text' })
  version: string;

  /** The address that asked, as the API resolved it with TRUST_PROXY. */
  @Column({ type: 'text', nullable: true })
  askedFrom: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  askedAt: Date;

  @Index()
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'text', default: 'pending' })
  status: DeviceCodeStatus;

  /** The seconds the runner must wait between polls; `slow_down` adds 5. */
  @Column({ type: 'int', default: 5 })
  intervalSeconds: number;

  @Column({ type: 'timestamptz', nullable: true })
  lastPolledAt: Date | null;

  /** Who approved or denied it, and when. */
  @Column({ type: 'uuid', nullable: true })
  answeredBy: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  answeredAt: Date | null;

  /** What the approval said: the workspace, `server` (Just me) or `workspace` (a team server), and the runner's name. */
  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;

  @Column({ type: 'text', nullable: true })
  kind: DeviceCodeKind | null;

  @Column({ type: 'text', nullable: true })
  runnerName: string | null;

  /** The runner made when the token was fetched. */
  @Column({ type: 'uuid', nullable: true })
  runnerId: string | null;
}
