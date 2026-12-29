// What GitHub's webhooks say about pull requests, heard by the pull request page
// (contracts/pull-request-review.md, "Webhooks"): the GitHub module's webhook handling raises a
// signal; PullEventsService drops what is kept of the pull request and sends `github.pull.updated`.
// In-process only: every instance that handles a delivery raises it. Framework-free.
import type { AskWhen } from '../../github/services/merge-states.service.js';
import type { PullPart } from './pull-parts.js';

export interface PullSignal {
  workspaceId: string;
  mountId: string;
  repo: string;
  number: number;
  parts: PullPart[];
  /** `pull_request` `edited` with a new body: GitHub's text, so one Otterflo didn't write reads as written on GitHub. */
  body?: { text: string; editor: string | null };
  /** When GitHub is asked whether it merges, now that this may have changed (contracts/github.md, "Ready to merge"); left out, by its parts. */
  ask?: AskWhen;
}

type Listener = (signal: PullSignal) => void | Promise<void>;

const listeners = new Set<Listener>();

export const pullSignals = {
  on(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Tells every listener; never throws. */
  async raise(signal: PullSignal): Promise<void> {
    if (!signal.parts.length && !signal.body) return;
    for (const listener of listeners) {
      try {
        await listener(signal);
      } catch {
        // A listener's failure never fails the webhook.
      }
    }
  },
};
