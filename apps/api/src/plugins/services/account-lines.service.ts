import { Injectable } from '@nestjs/common';
import { ActionItemsService } from '../../sharing/services/action-items.service.js';
import { PluginAccountsService } from './plugin-accounts.service.js';

/**
 * The line a chat shows when an agent changed an app account's rules (`action.done`,
 * contracts/agent-runs.md, "Events"): stored without the account's name, which a reader gets when
 * they see the account whole (PluginAccountsService).
 */
@Injectable()
export class AccountLinesService {
  constructor(items: ActionItemsService, accounts: PluginAccountsService) {
    items.set('account', async (ids, { workspaceId, userId }) => {
      const seen = await accounts.seen(workspaceId, userId, ids);
      return new Map([...seen].map(([id, account]) => [id, account.name]));
    });
  }
}
