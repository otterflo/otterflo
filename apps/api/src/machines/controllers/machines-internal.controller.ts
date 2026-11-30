import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { AppError, conflict, notFound, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { MachineStateReportDto, TerminalInputDto, TerminalReportDto } from '../dto/machines.dto.js';
import { TERMINAL_ENDED } from '../lib/machine-types.js';
import { PERSON_HEADER } from '../lib/terminal-routes.js';
import { PING_MS, streamTerminal } from '../lib/terminal-stream.js';
import { MachinesService } from '../services/machines.service.js';
import { MachineTerminalsService } from '../services/machine-terminals.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * For the runner (contracts/agent-runs.md, "Runner protocol for machines") and the other API
 * instances ("Several API instances"): `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`. `/internal`
 * is never public. The terminal's streams are joined in this instance's memory and never logged.
 * The routes for other instances answer from this instance's memory only, and never pass a request on.
 */
@ApiExcludeController()
@Public()
@Controller('internal/machines')
export class MachinesInternalController {
  constructor(
    private readonly machines: MachinesService,
    private readonly terminals: MachineTerminalsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** What became of a machine: its state, its sign-in and the account's four kept things. */
  @Post(':machineId/state')
  @HttpCode(204)
  async state(@Req() req: Request, @Param('machineId') machineId: string, @Body() body: MachineStateReportDto): Promise<void> {
    this.checkServiceToken(req);
    await this.machines.report(machineId, body);
  }

  /** The terminal's bytes, streamed by the runner as they come, until the terminal ends. */
  @Post(':machineId/terminals/:terminalId/output')
  @HttpCode(204)
  async output(@Req() req: Request, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string): Promise<void> {
    this.checkServiceToken(req);
    this.requireTerminal(machineId, terminalId);
    await this.terminals.output(terminalId, req);
  }

  /** The person's keystrokes, size and close, as lines of JSON, for as long as the terminal lasts. */
  @Get(':machineId/terminals/:terminalId/input')
  input(@Req() req: Request, @Res() res: Response, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string): void {
    this.checkServiceToken(req);
    this.requireTerminal(machineId, terminalId);
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    let open = true;
    const sink = {
      write: (line: string) => {
        if (open) res.write(line);
      },
      end: () => {
        if (!open) return;
        open = false;
        res.end();
      },
    };
    req.on('close', () => {
      open = false;
      this.terminals.disconnectInput(terminalId, sink);
    });
    this.terminals.connectInput(terminalId, sink);
  }

  /** For another instance: whether this one holds the terminal, and whether it ended. */
  @Get(':machineId/terminals/:terminalId')
  held(@Req() req: Request, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string): { ended: boolean; expiresAt: Date } {
    this.checkServiceToken(req);
    const terminal = this.requireTerminal(machineId, terminalId);
    return { ended: terminal.ended, expiresAt: terminal.expiresAt };
  }

  /** For another instance: its person's stream of the terminal, as lines of JSON, with an empty line every so often. */
  @Get(':machineId/terminals/:terminalId/person')
  person(@Req() req: Request, @Res() res: Response, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string): void {
    this.checkServiceToken(req);
    const terminal = this.personTerminal(req, machineId, terminalId);
    streamTerminal(req, res, (listener) => this.terminals.subscribe(terminal.id, listener), PING_MS, 'lines');
  }

  /** For another instance: its person's keystrokes or size. `409` once the terminal ended. */
  @Post(':machineId/terminals/:terminalId/person/input')
  @HttpCode(204)
  personInput(@Req() req: Request, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string, @Body() body: TerminalInputDto): void {
    this.checkServiceToken(req);
    const terminal = this.personTerminal(req, machineId, terminalId);
    if (terminal.ended || !this.terminals.input(terminal.id, body)) throw conflict(TERMINAL_ENDED);
  }

  /** For another instance: its person closed the terminal. */
  @Post(':machineId/terminals/:terminalId/person/close')
  @HttpCode(204)
  personClose(@Req() req: Request, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string): void {
    this.checkServiceToken(req);
    const terminal = this.personTerminal(req, machineId, terminalId);
    if (!terminal.ended) this.terminals.closeByPerson(terminal.id);
  }

  /** For another instance: what the runner reported to it of the machine whose terminal this one holds. */
  @Post(':machineId/terminals/:terminalId/report')
  @HttpCode(204)
  async terminalReport(@Req() req: Request, @Param('machineId') machineId: string, @Param('terminalId') terminalId: string, @Body() body: TerminalReportDto): Promise<void> {
    this.checkServiceToken(req);
    this.requireTerminal(machineId, terminalId);
    if (body.gone) this.terminals.machineGone(machineId);
    else await this.terminals.reported(machineId, body);
  }

  private requireTerminal(machineId: string, terminalId: string): { id: string; ended: boolean; expiresAt: Date } {
    const terminal = isUuid(machineId) && isUuid(terminalId) ? this.terminals.find(machineId, terminalId) : null;
    if (!terminal) throw notFound('No such sign-in terminal on this instance.');
    return terminal;
  }

  /** The terminal, if it is the person's another instance names (`x-otterflo-person`). */
  private personTerminal(req: Request, machineId: string, terminalId: string): { id: string; ended: boolean } {
    const userId = req.header(PERSON_HEADER) ?? '';
    const terminal = isUuid(machineId) && isUuid(terminalId) && isUuid(userId) ? this.terminals.find(machineId, terminalId, userId) : null;
    if (!terminal) throw notFound('No such sign-in terminal on this instance.');
    return terminal;
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
