import { Injectable } from '@nestjs/common';

/** What masks a remote runner's events again before they are stored: the values sent to its run. */
export type RemoteEventMask = (runId: string) => Promise<(<T>(data: T) => T) | null>;

/**
 * Lets the secrets module mask a remote runner's events a second time (contracts/run-locations.md,
 * "Secrets on a server", Masked twice) without RunsModule depending on it, as RunContextParts does
 * for the context. Without one, events are stored as the runner cleaned them.
 */
@Injectable()
export class RemoteEventMasks {
  private mask: RemoteEventMask | null = null;

  set(mask: RemoteEventMask): void {
    this.mask = mask;
  }

  for(runId: string): ReturnType<RemoteEventMask> {
    return this.mask ? this.mask(runId) : Promise.resolve(null);
  }
}
