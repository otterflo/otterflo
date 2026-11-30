import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { MachineDto, MachineEnvelopeDto, SignInDto, TerminalInputDto } from '../dto/machines.dto.js';
import { streamTerminal } from '../lib/terminal-stream.js';
import { MachinesService } from '../services/machines.service.js';
import { MachineTerminalRoutesService } from '../services/machine-terminal-routes.service.js';
import { MachineTerminalsService, type TerminalEvent } from '../services/machine-terminals.service.js';

const ONLY_YOU = "An API key or an agent's run token: only the person sets up and uses their machine, from Otterflo itself.";

/**
 * A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine", "Endpoints"):
 * Claude Code on their own Claude plan, in a machine of their own where they sign in to Claude
 * themselves. Signed in only; anyone but its person gets 404.
 */
@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class MachinesController {
  constructor(
    private readonly machines: MachinesService,
    private readonly terminals: MachineTerminalsService,
    private readonly routes: MachineTerminalRoutesService,
  ) {}

  @Get('workspaces/:id/machines/mine')
  @ApiOperation({
    summary: 'Your cloud machine',
    description: 'Your machine in the workspace: the one you have, else the one that went last (`gone`, within its retention, so you can see why), else `machine: null`. `offered`: whether this server offers cloud machines.',
  })
  @ApiOkResponse({ type: MachineEnvelopeDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: ONLY_YOU })
  async mine(@CurrentActor() actor: Actor, @Param('id') workspaceId: string): Promise<MachineEnvelopeDto> {
    return this.machines.mine(actor, workspaceId);
  }

  @Post('workspaces/:id/machines/mine')
  @ApiOperation({
    summary: 'Set up your cloud machine',
    description: '`201` with your new machine, `creating`; `200` with the one you have. Sign in to Claude in it next.',
  })
  @ApiCreatedResponse({ type: MachineDto })
  @ApiOkResponse({ type: MachineDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`machines_off`, or `claude_code_unavailable`.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: ONLY_YOU })
  async create(@CurrentActor() actor: Actor, @Param('id') workspaceId: string, @Res({ passthrough: true }) res: Response): Promise<MachineDto> {
    const { machine, created } = await this.machines.createMine(actor, workspaceId);
    res.status(created ? 201 : 200);
    return machine;
  }

  @Post('machines/:machineId/sign-in')
  @ApiOperation({
    summary: 'Sign in to Claude in your cloud machine',
    description:
      "Starts Claude Code's own sign-in in the machine, in a terminal, for 10 minutes: open its stream, then send what claude.ai shows you. " +
      "`409` `signed_in` while signed in (except within 3 days of the sign-in's end), `terminal_open` with the open one's `terminalId`.",
  })
  @ApiCreatedResponse({ type: SignInDto })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  signIn(@CurrentActor() actor: Actor, @Param('machineId') machineId: string): Promise<SignInDto> {
    return this.machines.signIn(actor, machineId);
  }

  @Get('machines/:machineId/terminals/:terminalId')
  @ApiOperation({
    summary: 'The sign-in terminal',
    description:
      "Server-sent events: `output` `{ data }` (the terminal's bytes, base64, as they come), then `ended` `{ reason, signIn }` (`exited`, `closed`, `expired`, `machine_gone`), after which the stream ends. Nothing is kept: a reconnect gets only what comes after it.",
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async stream(
    @CurrentActor() actor: Actor,
    @Param('machineId') machineId: string,
    @Param('terminalId') terminalId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const terminal = await this.machines.terminalOf(actor, machineId, terminalId);
    // From this instance's memory, or through the API instance holding it.
    const subscribe = terminal.here ? (listener: (event: TerminalEvent) => void) => this.terminals.subscribe(terminal.id, listener) : await this.routes.stream(terminal);
    streamTerminal(req, res, subscribe);
  }

  @Post('machines/:machineId/terminals/:terminalId/input')
  @HttpCode(204)
  @ApiOperation({ summary: 'Type into the sign-in terminal', description: "Keystrokes as UTF-8 text (at most 4 KiB a request), or the terminal's size. `409` once it ended." })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async input(
    @CurrentActor() actor: Actor,
    @Param('machineId') machineId: string,
    @Param('terminalId') terminalId: string,
    @Body() body: TerminalInputDto,
  ): Promise<void> {
    await this.machines.input(actor, machineId, terminalId, body);
  }

  @Delete('machines/:machineId/terminals/:terminalId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Close the sign-in terminal', description: 'The sign-in stops, as Ctrl-C would.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async close(@CurrentActor() actor: Actor, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string): Promise<void> {
    await this.machines.closeTerminal(actor, machineId, terminalId);
  }

  @Post('machines/:machineId/sign-out')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Sign out of Claude in your cloud machine',
    description: "Claude Code's own `claude auth logout` in the machine, which removes and revokes its sign-in. The machine and its conversations stay. `409` while runs go on it.",
  })
  @ApiAcceptedResponse({ type: MachineDto })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  signOut(@CurrentActor() actor: Actor, @Param('machineId') machineId: string): Promise<MachineDto> {
    return this.machines.signOut(actor, machineId);
  }

  @Delete('machines/:machineId')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Forget your cloud machine',
    description: 'A sign-out first, then the machine is deleted with its disk, its conversations, what was installed in it and the Claude sign-in. It is `gone` (`forgotten`).',
  })
  @ApiAcceptedResponse({ type: MachineDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  forget(@CurrentActor() actor: Actor, @Param('machineId') machineId: string): Promise<MachineDto> {
    return this.machines.forget(actor, machineId);
  }
}
