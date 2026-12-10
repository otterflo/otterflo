import { Module } from '@nestjs/common';
import { CloudModule } from '../cloud/cloud.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { WebToolsService } from './services/web-tools.service.js';

/**
 * The web tools (contracts/web-tools.md): web_search and web_fetch on the MCP server, through the
 * web service (Otterflo Cloud's, or a server's own), priced in the budgets.
 */
@Module({
  imports: [CloudModule, SpendModule],
  providers: [WebToolsService],
  exports: [WebToolsService],
})
export class WebToolsModule {}
