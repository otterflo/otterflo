import { Body, Controller, Delete, Get, HttpCode, Param, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { BudgetDto, BudgetsDto, MonthQueryDto, SetBudgetDto } from '../dto/spend.dto.js';
import { BudgetsService } from '../services/budgets.service.js';

@ApiTags('Spend')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/budgets')
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  @ApiOperation({
    summary: 'Monthly budgets, with the month’s spend',
    description: 'Owners and admins get every budget; members those that charge them (the workspace’s, their teams’, their own).',
  })
  @ApiOkResponse({ type: BudgetsDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: MonthQueryDto): Promise<BudgetsDto> {
    return this.budgets.list(actor, id, query.month);
  }

  @Put()
  @ApiOperation({ summary: 'Set a monthly budget', description: 'Owners and admins. One per scope and team or person: setting it again changes its limit.' })
  @ApiOkResponse({ type: BudgetDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  set(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SetBudgetDto): Promise<BudgetDto> {
    return this.budgets.set(actor, id, body);
  }

  @Delete(':budgetId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a monthly budget', description: 'Owners and admins.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('budgetId') budgetId: string): Promise<void> {
    await this.budgets.remove(actor, id, budgetId);
  }
}
