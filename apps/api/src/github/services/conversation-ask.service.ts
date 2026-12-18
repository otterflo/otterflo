import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/lib/errors.js';
import type { RunFixesCheck } from '../../runs/lib/check-fix.js';

/** What Otterflo is asked to do in a conversation (contracts/pull-request-review.md, "Asking Otterflo"). */
export interface AskInput {
  /** `github_task_branches.id`. */
  branchId: string;
  /** Who asked. */
  person: { userId: string; name: string };
  kind: 'pull_conflicts' | 'check_failed' | 'undo_conflict';
  /** The ask, as the person's message. */
  text: string;
  /** Fenced as data from outside Otterflo. */
  data: unknown;
  /** `check_failed`: the run is marked as fixing it. */
  fixesCheck?: RunFixesCheck;
}

export interface AskResult {
  runId: string | null;
  delivered: 'new_run' | 'message';
  chatId?: string;
  taskId?: string;
}

/**
 * Asking Otterflo in a pull request's conversation (contracts/pull-request-review.md, "Asking
 * Otterflo"): the next message of a run going for the asker, or a new run as a watched pull
 * request's wake starts one. "Ask Otterflo to fix" on conflicts and checks, and Undo this turn's
 * conflicts (contracts/git-changes.md, "Conflicts: Ask Otterflo to fix").
 */
@Injectable()
export class ConversationAskService {
  // stream R fills this in (specs/pull-request-review.md)
  async ask(_input: AskInput): Promise<AskResult> {
    throw new AppError('not_built', 'Asking Otterflo to fix is not built yet.', 501);
  }
}
