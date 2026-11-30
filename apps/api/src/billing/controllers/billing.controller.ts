import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { AutoTopUpDto, BillingCheckoutDto, ChangeBillingPlanDto, CreditLedgerQueryDto, CreditTopUpDto, InvoicesQueryDto } from '../dto/billing.dto.js';
import { BillingService } from '../services/billing.service.js';
import { WorkspacePlansService } from '../services/workspace-plans.service.js';

const OBJECT = { schema: { type: 'object' } } as const;

/**
 * A hosted workspace's billing, Settings › Billing (contracts/product-api.md, "Billing (hosted)"),
 * and any workspace's plan and features ("A workspace's plan and features").
 */
@ApiTags('Billing')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly plans: WorkspacePlansService,
  ) {}

  @Get('billing/plans')
  @ApiOperation({ summary: 'The plans, credit and overage prices (hosted)' })
  @ApiOkResponse(OBJECT)
  plansOffered() {
    return this.billing.plansOffered();
  }

  @Get('workspaces/:id/plan')
  @ApiOperation({ summary: "A workspace's plan and its Business features", description: 'Hosted: the workspace’s own plan, gating features. Self-hosted: the account’s plan, gating nothing.' })
  @ApiOkResponse(OBJECT)
  plan(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.plans.planFor(actor, id);
  }

  @Get('workspaces/:id/billing')
  @ApiOperation({ summary: "A hosted workspace's billing", description: 'Members. Plan, seats, allowances, credit, card. `canManage`: the caller is an owner.' })
  @ApiOkResponse(OBJECT)
  get(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.billing.get(actor, id);
  }

  @Post('workspaces/:id/billing/checkout')
  @ApiOperation({ summary: 'Stripe Checkout: a first subscription, or credit', description: 'Owners. Send the browser to `url`.' })
  @ApiCreatedResponse(OBJECT)
  checkout(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: BillingCheckoutDto) {
    return this.billing.checkout(actor, id, body);
  }

  @Put('workspaces/:id/billing/plan')
  @ApiOperation({ summary: 'Change the plan', description: 'Owners. Higher: now. Lower, Free, or yearly to monthly: at the period’s end.' })
  @ApiOkResponse(OBJECT)
  changePlan(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ChangeBillingPlanDto) {
    return this.billing.changePlan(actor, id, body);
  }

  @Post('workspaces/:id/billing/portal')
  @ApiOperation({ summary: "Stripe's Customer Portal", description: 'Owners. The card, billing details and invoices.' })
  @ApiCreatedResponse(OBJECT)
  portal(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.billing.portal(actor, id);
  }

  @Post('workspaces/:id/billing/credit/top-ups')
  @ApiOperation({ summary: 'Buy credit on the saved card', description: 'Owners. $25 blocks.' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'A repeat answers the first answer.' })
  @ApiCreatedResponse(OBJECT)
  topUp(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreditTopUpDto, @Headers('idempotency-key') key: string | undefined) {
    return this.billing.topUp(actor, id, body, key);
  }

  @Put('workspaces/:id/billing/credit/auto-top-up')
  @HttpCode(200)
  @ApiOperation({ summary: 'Auto top-up on or off', description: 'Owners.' })
  @ApiOkResponse(OBJECT)
  autoTopUp(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: AutoTopUpDto) {
    return this.billing.autoTopUp(actor, id, body);
  }

  @Get('workspaces/:id/billing/credit/ledger')
  @ApiOperation({ summary: 'Credit in and out, newest first', description: 'Members.' })
  @ApiOkResponse(OBJECT)
  ledger(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: CreditLedgerQueryDto) {
    return this.billing.ledger(actor, id, query);
  }

  @Get('workspaces/:id/billing/invoices')
  @ApiOperation({ summary: 'Invoices, newest first', description: 'Members.' })
  @ApiOkResponse(OBJECT)
  invoices(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: InvoicesQueryDto) {
    return this.billing.invoices(actor, id, query);
  }
}
