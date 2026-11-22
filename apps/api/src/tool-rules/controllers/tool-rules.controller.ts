import { Body, Controller, Delete, Get, HttpCode, Param, ParseBoolPipe, Put, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { invalid } from '../../common/lib/errors.js';
import { SetToolRuleDto, TOOL_NAME_PATTERN, ToolRuleDto, ToolRulesDto } from '../dto/tool-rules.dto.js';
import { ToolRulesService } from '../services/tool-rules.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/tool-rules')
export class ToolRulesController {
  constructor(private readonly rules: ToolRulesService) {}

  @Get()
  @ApiOperation({
    summary: "The workspace's tool rules and the caller's own",
    description: 'Allowed runs a tool, Ask waits for an approval, Off never offers it. Tools with no rule: read-only tools are allowed, others ask.',
  })
  @ApiOkResponse({ type: ToolRulesDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ToolRulesDto> {
    return this.rules.list(actor, id);
  }

  @Put()
  @ApiOperation({
    summary: 'Set a tool rule',
    description: "A workspace rule needs an owner or admin. A personal rule is the caller's own and wins over the workspace's, except Off.",
  })
  @ApiOkResponse({ type: ToolRuleDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  set(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SetToolRuleDto): Promise<ToolRuleDto> {
    return this.rules.set(actor, id, body);
  }

  @Delete(':tool')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a tool rule', description: 'The tool goes back to the default.' })
  @ApiQuery({ name: 'personal', required: false, type: Boolean })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('tool') tool: string,
    @Query('personal', new ParseBoolPipe({ optional: true })) personal?: boolean,
  ): Promise<void> {
    if (!TOOL_NAME_PATTERN.test(tool)) throw invalid('tool must be a tool name such as write_file, or *');
    await this.rules.remove(actor, id, tool, personal ?? false);
  }
}
