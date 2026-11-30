import { Injectable, Logger } from '@nestjs/common';
import { authRateLimitOn } from '../../auth/lib/auth.options.js';
import { AppError } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { type CapDecision, MailCapCounter, mailCapsFrom } from '../lib/mail-caps.js';

/** A cap refused an email: `429 rate_limited`, with the seconds until it may go (`retryAfter`). */
export class MailCapError extends AppError {
  constructor(readonly decision: Extract<CapDecision, { allowed: false }>) {
    super('rate_limited', decision.message, 429, { reason: decision.reason, retryAfter: decision.retryAfterSeconds });
  }
}

/** The email caps (mail-caps.ts) on this server's Redis, with its settings. */
@Injectable()
export class MailCapsService {
  private readonly logger = new Logger(MailCapsService.name);
  readonly counter: MailCapCounter;

  constructor(@InjectEnv() env: Env, redis: RedisService) {
    this.counter = new MailCapCounter(mailCapsFrom(env, authRateLimitOn(env)), redis.client, (message) => this.logger.warn(message));
  }

  /** Throws MailCapError when this workspace may send no more invitations today. */
  async takeInvitation(workspaceId: string): Promise<void> {
    const decision = await this.counter.invitation(workspaceId);
    if (!decision.allowed) throw new MailCapError(decision);
  }

  /** Throws MailCapError when the deployment's daily ceiling is reached. */
  async takeSend(): Promise<void> {
    const decision = await this.counter.send();
    if (!decision.allowed) {
      this.logger.warn('The daily email ceiling (MAIL_DAILY_LIMIT) is reached: no more email goes out until midnight UTC.');
      throw new MailCapError(decision);
    }
  }
}
