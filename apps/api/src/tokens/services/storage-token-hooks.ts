import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';

/** Called after a signed-in session got a storage token, with the workspace's id. */
export type SessionTokenListener = (actor: Actor, workspaceId: string) => Promise<void>;

/**
 * Work that follows a signed-in session's storage token (POST /v1/workspaces/:id/storage-token),
 * never an API key's, a run's or a connected agent's: the one-time rename of the person's own My
 * files designs (MyFilesDesignsService) registers here, so the tokens module needs nothing of it.
 * Listeners run after the answer is on its way, and their failures are logged, never answered.
 */
@Injectable()
export class StorageTokenHooks {
  private readonly logger = new Logger(StorageTokenHooks.name);
  private readonly listeners: SessionTokenListener[] = [];

  add(listener: SessionTokenListener): void {
    this.listeners.push(listener);
  }

  /** Runs the listeners on a later turn, so the token's answer doesn't wait for them. Never throws. */
  sessionToken(actor: Actor, workspaceId: string): void {
    if (!this.listeners.length) return;
    setImmediate(() => {
      for (const listener of this.listeners) {
        void listener(actor, workspaceId).catch((error: unknown) =>
          this.logger.warn(`After the storage token of ${actor.userId} in ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`),
        );
      }
    });
  }
}
