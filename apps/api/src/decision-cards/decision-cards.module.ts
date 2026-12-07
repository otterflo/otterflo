import { forwardRef, Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { GithubModule } from '../github/github.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SwarmsModule } from '../swarms/swarms.module.js';
import { DecisionCardsService } from './services/decision-cards.service.js';

/**
 * Decision cards (contracts/agent-swarms.md, "Asking the person: decision cards"): `ask_person`,
 * `ask_to_merge` and `close_card` for runs, answered with the approvals route (DecisionHooks), the
 * answer going back to the run as the person's message. A run that asked parks at its turn's end
 * (TurnCards); a merge goes through the workspace's GitHub provider as the App.
 */
@Module({
  imports: [ApprovalsModule, ChatsModule, RunsModule, SwarmsModule, forwardRef(() => GithubModule)],
  providers: [DecisionCardsService],
  exports: [DecisionCardsService],
})
export class DecisionCardsModule {}
