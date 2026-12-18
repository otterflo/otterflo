import { Injectable } from '@nestjs/common';
import { GithubAccountsService } from '../../github-accounts/services/github-accounts.service.js';
import type { ActorInput, GithubActor } from '../../github/lib/github-actor.js';
import { githubAccountRequired, githubReconnect } from '../../github/lib/github-calls.js';
import type { Ability, PersonAccount, PullActors } from '../lib/seams.js';

/**
 * Who a person's write on a pull request acts as, from stream A's GithubAccountsService
 * (contracts/github-accounts.md, "Choosing the actor"), in the page's words: `canAct`'s refusals
 * as the sentences the buttons show ("Connect GitHub to approve as yourself.").
 */
@Injectable()
export class AccountActors implements PullActors {
  constructor(private readonly accounts: GithubAccountsService) {}

  actorFor(input: ActorInput): Promise<GithubActor> {
    return this.accounts.actorFor(input);
  }

  async canAct(input: ActorInput): Promise<Ability> {
    const ability = await this.accounts.canAct(input);
    if (ability.allowed) return ability;
    const reason = ability.reason === 'github_reconnect' ? githubReconnect().message : ability.reason === 'github_account_required' ? githubAccountRequired(input.action).message : ability.reason;
    return { ...ability, reason };
  }

  agentActor(run: { id: string; agent: { name: string }; startedBy: { userId: string; name: string } }): GithubActor {
    return this.accounts.agentActor(run);
  }

  peopleByLogin(workspaceId: string, logins: readonly string[]): Promise<Map<string, { userId: string; name: string }>> {
    return this.accounts.peopleByLogin(workspaceId, logins);
  }

  async account(userId: string): Promise<PersonAccount> {
    const [reason, link] = await Promise.all([this.accounts.unavailableReason(), this.accounts.linkOf(userId)]);
    return { available: reason === null, connected: link?.status === 'active', login: link?.login ?? null, needsReconnect: link?.status === 'needs_reconnect' };
  }
}
