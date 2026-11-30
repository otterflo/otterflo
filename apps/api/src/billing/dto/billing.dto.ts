import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CHOOSABLE_PLANS, type ChoosablePlan, INTERVALS, type Interval, PAID_PLANS, type PaidPlan } from '../lib/billing-wire.js';

/** `POST /v1/workspaces/:id/billing/checkout`: a first subscription, or credit (contracts/product-api.md, "Billing (hosted)"). */
export class BillingCheckoutDto {
  @ApiProperty({ enum: ['subscription', 'credit'] })
  @IsIn(['subscription', 'credit'])
  kind: 'subscription' | 'credit';

  @ApiPropertyOptional({ enum: PAID_PLANS, description: 'For a subscription.' })
  @IsOptional()
  @IsIn(PAID_PLANS)
  plan?: PaidPlan;

  @ApiPropertyOptional({ enum: INTERVALS, description: 'For a subscription.' })
  @IsOptional()
  @IsIn(INTERVALS)
  interval?: Interval;

  @ApiPropertyOptional({ minimum: 1, description: "A yearly subscription's committed seats (at least the last 30 days' active editors, the default)." })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  seats?: number;

  @ApiPropertyOptional({ minimum: 1, description: 'For credit: $25 blocks.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  blocks?: number;
}

/** `PUT /v1/workspaces/:id/billing/plan`. */
export class ChangeBillingPlanDto {
  @ApiProperty({ enum: CHOOSABLE_PLANS })
  @IsIn(CHOOSABLE_PLANS)
  plan: ChoosablePlan;

  @ApiPropertyOptional({ enum: INTERVALS, description: 'Ignored for free.' })
  @IsOptional()
  @IsIn(INTERVALS)
  interval?: Interval;
}

/** `POST /v1/workspaces/:id/billing/credit/top-ups`. */
export class CreditTopUpDto {
  @ApiProperty({ minimum: 1, description: '$25 blocks, paid on the saved card.' })
  @IsInt()
  @Min(1)
  @Max(1000)
  blocks: number;
}

/** `PUT /v1/workspaces/:id/billing/credit/auto-top-up`. */
export class AutoTopUpDto {
  @ApiProperty()
  @IsBoolean()
  on: boolean;
}

/** `GET /v1/workspaces/:id/billing/credit/ledger`. */
export class CreditLedgerQueryDto {
  @ApiPropertyOptional({ description: 'The `next` of the page before.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  before?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** `GET /v1/workspaces/:id/billing/invoices`. */
export class InvoicesQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
