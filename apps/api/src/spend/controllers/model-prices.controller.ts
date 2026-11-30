import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ModelPriceDto, SetModelPriceDto } from '../dto/spend.dto.js';
import { ModelPricesService } from '../services/model-prices.service.js';

@ApiTags('Spend')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/model-prices')
export class ModelPricesController {
  constructor(private readonly prices: ModelPricesService) {}

  @Get()
  @ApiOperation({ summary: 'Prices for OpenAI-compatible models', description: 'In US dollars per million tokens. The runner prices every other model itself.' })
  @ApiOkResponse({ type: ModelPriceDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ModelPriceDto[]> {
    return this.prices.list(actor, id);
  }

  @Put()
  @ApiOperation({ summary: 'Set a model’s price', description: 'Owners and admins. Runs on a model without a price can’t start while a monthly budget charges them.' })
  @ApiOkResponse({ type: ModelPriceDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  set(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SetModelPriceDto): Promise<ModelPriceDto> {
    return this.prices.set(actor, id, body);
  }

  @Delete(':priceId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a model’s price', description: 'Owners and admins.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('priceId') priceId: string): Promise<void> {
    await this.prices.remove(actor, id, priceId);
  }
}
