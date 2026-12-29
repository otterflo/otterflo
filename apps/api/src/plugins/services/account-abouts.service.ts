import { Injectable } from '@nestjs/common';
import { AboutKindsService } from '../../chats/services/about-kinds.service.js';
import { nameInQuotes } from '../../common/lib/quoted-text.js';
import { PluginAccountsService, providerName } from './plugin-accounts.service.js';

/**
 * Messages about a connected account (contracts/product-api.md, "What a message is about"): for who
 * sees the account whole, as its own page is. Someone else's own account is nobody else's to name.
 */
@Injectable()
export class AccountAboutsService {
  constructor(kinds: AboutKindsService, accounts: PluginAccountsService) {
    kinds.set('account', {
      resolve: async (id, { actor, workspaceId }) => {
        const { account } = await accounts.readable(actor, id);
        if (account.workspace_id !== workspaceId) return null;
        return {
          id: account.id,
          name: account.name,
          uses: { accounts: [account.id] },
          said: `the connected account ${nameInQuotes(account.name)} (${providerName(account.provider)}, id ${account.id})`,
        };
      },
      visible: async (items, reader) => {
        const seen = await accounts.seen(reader.workspaceId, reader.userId, items.map(({ about }) => about.id));
        return items.map(({ about }) => seen.has(about.id));
      },
    });
  }
}
