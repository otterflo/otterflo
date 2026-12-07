import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import type { ApprovalDto, DecideApprovalDto } from '../dto/approvals.dto.js';
import type { Approval } from '../entities/approval.entity.js';

/**
 * The decision cards' part in the approvals routes (contracts/agent-swarms.md, "Asking the person:
 * decision cards"), so ApprovalsModule needn't depend on the module that answers them: answering one
 * (a merge card merges first, and the answer goes back to its run as the person's message), and
 * reading merge cards' pull requests again before a list shows them. Unset, decision cards can't be
 * answered (`503`) and lists show them as they were.
 */
@Injectable()
export class DecisionHooks {
  /** Answers a decision card, for its person, checked as any answer is: throws to refuse. */
  decide: ((actor: Actor, approval: Approval, input: DecideApprovalDto) => Promise<ApprovalDto>) | null = null;
  /** Brings merge cards' pull requests up to date (at most every 30 seconds each); never throws. */
  refresh: ((approvals: readonly Approval[]) => Promise<void>) | null = null;
}
