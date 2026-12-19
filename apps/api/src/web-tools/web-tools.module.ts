import { Module } from '@nestjs/common';
import { CloudModule } from '../cloud/cloud.module.js';
import { LookupSpendService } from '../lookups/services/lookup-spend.service.js';
import { SpendModule } from '../spend/spend.module.js';
import { WebToolsService } from './services/web-tools.service.js';

/**
 * The web tools (contracts/web-tools.md): web_search and web_fetch on the MCP server, through the
 * web service (Otterflo Cloud's, or a server's own), priced in the budgets. They count toward the
 * built-in lookups' monthly cap and numbers (contracts/lookups.md, "Spend and the cap"), so the
 * lookups' spend is provided here, and the lookups module shares this module's service.
 */
@Module({
  imports: [CloudModule, SpendModule],
  providers: [WebToolsService, LookupSpendService],
  exports: [WebToolsService, LookupSpendService],
})
export class WebToolsModule {}
