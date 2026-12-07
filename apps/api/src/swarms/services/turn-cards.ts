import { Injectable } from '@nestjs/common';

/**
 * A run's decision cards at its turn's end (contracts/agent-swarms.md, "Asking the person: decision
 * cards"): a run that asked its person ends its turn as a lead waiting for its agents does, parked and
 * holding nothing, and its person's answer wakes it. The decision cards module sets the reader (open
 * cards, and answers not yet delivered) and hears each park, so an answer that came while the run
 * worked reaches it then. Unset, cards keep no run waiting.
 */
@Injectable()
export class TurnCards {
  private reader: ((runId: string) => Promise<number>) | null = null;
  private onPark: ((runId: string) => Promise<void>) | null = null;

  set(reader: (runId: string) => Promise<number>, onPark: (runId: string) => Promise<void>): void {
    this.reader = reader;
    this.onPark = onPark;
  }

  /** The run's decision cards waiting for its person, and answers on their way to it. */
  async waiting(runId: string): Promise<number> {
    return this.reader ? this.reader(runId) : 0;
  }

  /** The run parked: answers that came meanwhile go to it now, which wakes it. */
  async parked(runId: string): Promise<void> {
    if (this.onPark) await this.onPark(runId);
  }
}
