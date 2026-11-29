import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { AppError, notFound, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { MachineStateReportDto } from '../dto/machines.dto.js';
import { MachinesService } from '../services/machines.service.js';
import { MachineTerminalsService } from '../services/machine-terminals.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * For the runner only (contracts/agent-runs.md, "Runner protocol for machines"):
 * `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`. `/internal` is never public. The terminal's two
 * streams are joined in this instance's memory and never logged.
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

  private requireTerminal(machineId: string, terminalId: string): void {
    if (!isUuid(machineId) || !isUuid(terminalId) || !this.terminals.find(machineId, terminalId)) {
      throw notFound('No such sign-in terminal on this instance.');
    }
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
