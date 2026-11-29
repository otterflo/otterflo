import { readFile } from 'node:fs/promises';
import { Injectable, Logger } from '@nestjs/common';
import { unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { installScriptFor, installScriptPath } from '../lib/install-script.js';

/**
 * `GET /install/runner` (contracts/run-locations.md, "Install"): the runner's install script for
 * this deployment, its `DEFAULT_API_URL=` naming this API's public address. Read once, then kept.
 */
@Injectable()
export class InstallScriptService {
  private readonly logger = new Logger(InstallScriptService.name);
  private served: Promise<string> | null = null;

  constructor(@InjectEnv() private readonly env: Env) {}

  script(): Promise<string> {
    this.served ??= readFile(installScriptPath(), 'utf8')
      .then((script) => installScriptFor(script, this.env.API_PUBLIC_URL))
      .catch((error: unknown) => {
        this.served = null;
        this.logger.error(`The runner's install script can't be served: ${error instanceof Error ? error.message : String(error)}`);
        throw unavailable("This Otterflo server can't hand out the runner's install script right now. Its operator can set RUNNER_INSTALL_SCRIPT.");
      });
    return this.served;
  }
}
