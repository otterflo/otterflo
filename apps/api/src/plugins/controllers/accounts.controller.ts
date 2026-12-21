import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ActionsQueryDto, ConnectAccountDto, ConnectMailboxDto, ConnectWithKeyDto, DefaultNameQueryDto, ListAccountsQueryDto, OwnerChangeQueryDto, UpdateAccountDto } from '../dto/plugins.dto.js';
import { AccountSharingService } from '../services/account-sharing.service.js';
import { ConnectFlowsService } from '../services/connect-flows.service.js';
import { MailSettingsService } from '../services/mail-settings.service.js';
import { PluginAccountsService } from '../services/plugin-accounts.service.js';
import { PluginCallsService } from '../services/plugin-calls.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

/** App accounts in a workspace: listing and connecting (contracts/plugins.md, "Account routes"). */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins/accounts')
export class WorkspaceAccountsController {
  constructor(
    private readonly accounts: PluginAccountsService,
    private readonly flows: ConnectFlowsService,
    private readonly mailSettings: MailSettingsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The app accounts the caller can see' })
  @ApiOkResponse({ schema: { type: 'array', items: { type: 'object' } } })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListAccountsQueryDto) {
    return this.accounts.list(actor, id, query.provider);
  }

  @Get('default-name')
  @ApiOperation({
    summary: 'The name a new account starts with',
    description: "\"Sam's LinkedIn\" for your own, \"Acme LinkedIn\" for the workspace's. `taken`: an account of the provider here has it, so a new one left unnamed gets its handle added.",
  })
  @ApiOkResponse({ schema: { type: 'object', properties: { name: { type: 'string' }, taken: { type: 'boolean' } } } })
  defaultName(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: DefaultNameQueryDto) {
    return this.accounts.suggestName(actor, id, query);
  }

  @Post('connect')
  @ApiOperation({ summary: 'Connect an account through Otterflo Cloud', description: 'Anyone for their own, owners and admins for the workspace’s (W121a). Open `url` in a new tab. 409 when the server isn’t linked or plugins are off; 503 when Otterflo Cloud can’t be reached.' })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  connect(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ConnectAccountDto) {
    return this.flows.start(actor, id, body);
  }

  @Post('key')
  @ApiOperation({ summary: 'Connect an account with a pasted key', description: 'Providers the connect service connects with a pasted key (the catalog lists `api_key` for them). The key goes to Otterflo Cloud only.' })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  key(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ConnectWithKeyDto) {
    return this.flows.connectWithKey(actor, id, body);
  }

  @Get('imap/settings')
  @ApiOperation({
    summary: "A mailbox's IMAP and SMTP settings, looked up (W123)",
    description: "Through Otterflo Cloud's lookup (Thunderbird's list) on a linked server, else this server's own (well-known providers, then the domain's DNS). `from` says which. Never connects to a mail server.",
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  imapSettings(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('email') email: string) {
    return this.mailSettings.lookUp(actor, id, email);
  }

  @Post('imap')
  @ApiOperation({ summary: 'Test or connect an IMAP mailbox (W123)', description: '`dryRun: true` answers the checks and keeps nothing (200); otherwise 201 with the account, or 400 with the checks.' })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  async imap(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ConnectMailboxDto, @Res({ passthrough: true }) res: Response) {
    const answer = await this.flows.connectMailbox(actor, id, body as unknown as Record<string, unknown>);
    // A test keeps nothing: 200. A connected mailbox: 201.
    if (body.dryRun === true) res.status(200);
    return answer;
  }
}

/** One app account (contracts/plugins.md, "Account routes"). */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/plugins/accounts/:accountId')
export class AccountsController {
  constructor(
    private readonly accounts: PluginAccountsService,
    private readonly flows: ConnectFlowsService,
    private readonly calls: PluginCallsService,
    private readonly sharing: AccountSharingService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'An account, whole (W122)' })
  @ApiOkResponse({ schema: { type: 'object' } })
  get(@CurrentActor() actor: Actor, @Param('accountId') accountId: string) {
    return this.accounts.get(actor, accountId);
  }

  @Get('owner-change')
  @ApiOperation({
    summary: 'What moving it to another owner would stop (P20)',
    description: '`{ to, teamsLosing, routines, approvals, lookups }`: the teams that lose it, the routines that pause, the waiting cards canceled and the lookups that go back to Otterflo’s own.',
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  ownerChange(@CurrentActor() actor: Actor, @Param('accountId') accountId: string, @Query() query: OwnerChangeQueryDto) {
    return this.sharing.preview(actor, accountId, query.to, query.teams);
  }

  @Patch()
  @ApiOperation({
    summary: 'Change its name, rules, who can use it, whose it is, or a direct mailbox’s login',
    description: 'A name another account of the provider here has answers 409. `owner` moves it between the team and the caller (P20).',
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  async update(@CurrentActor() actor: Actor, @Param('accountId') accountId: string, @Body() body: UpdateAccountDto) {
    if (body.owner !== undefined) {
      const moved = await this.sharing.change(actor, accountId, { owner: body.owner, usedBy: body.usedBy });
      if (body.name === undefined && body.rules === undefined && body.apiRules === undefined) return moved;
      return this.accounts.update(actor, accountId, { name: body.name, rules: body.rules, apiRules: body.apiRules });
    }
    if (body.password !== undefined || body.mail !== undefined) await this.flows.updateMailbox(actor, accountId, body);
    if (body.name !== undefined || body.rules !== undefined || body.apiRules !== undefined || body.usedBy !== undefined) return this.accounts.update(actor, accountId, body);
    return this.accounts.get(actor, accountId);
  }

  @Post('reconnect')
  @ApiOperation({ summary: 'Reconnect it (W122)', description: 'A connect flow for the same account.' })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  reconnect(@CurrentActor() actor: Actor, @Param('accountId') accountId: string) {
    return this.flows.reconnect(actor, accountId);
  }

  @Post('test')
  @HttpCode(200)
  @ApiOperation({ summary: 'Test a direct mailbox again (W123)' })
  @ApiOkResponse({ schema: { type: 'object' } })
  test(@CurrentActor() actor: Actor, @Param('accountId') accountId: string) {
    return this.flows.testMailbox(actor, accountId);
  }

  @Get('actions')
  @ApiOperation({ summary: 'Recent agent actions (W122)', description: 'Newest first. Never the calls’ input or output.' })
  @ApiOkResponse({ schema: { type: 'array', items: { type: 'object' } } })
  actions(@CurrentActor() actor: Actor, @Param('accountId') accountId: string, @Query() query: ActionsQueryDto) {
    return this.calls.actions(actor, accountId, query);
  }

  @Delete()
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Disconnect it', description: 'Default 8: allowed; routines that need it pause and their owners get an Inbox item.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  disconnect(@CurrentActor() actor: Actor, @Param('accountId') accountId: string) {
    return this.accounts.disconnect(actor, accountId);
  }
}
