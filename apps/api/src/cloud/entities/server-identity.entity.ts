import { CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * The server's own id (contracts/cloud-services.md, "Identity"): one row, made on the API's first
 * start and kept. Sent to Otterflo Cloud as `Otterflo-Server`; a link binds its instance to it.
 */
@Entity({ name: 'server_identity' })
export class ServerIdentity {
  @PrimaryColumn({ type: 'uuid' })
  serverId: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
