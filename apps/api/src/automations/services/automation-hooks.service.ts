import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, conflict, notFound, unauthorized, unavailable } from '../../common/lib/errors.js';
import { safeText } from '../../common/lib/safe-text.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { Automation } from '../entities/automation.entity.js';
import { type FiringPayload, LIMITS } from '../lib/automation-types.js';
import { SIGNATURE_HEADER, SIGNATURE_TOLERANCE_SECONDS, verifySignature } from '../lib/signature.js';
import { deriveWebhookSecretKek, openWebhookSecret } from '../lib/webhook-secret-crypto.js';
import type { HookAcceptedDto } from '../dto/automations.dto.js';
import { AutomationFiringService } from './automation-firing.service.js';

/** Requests one hook may get a minute, signed or not. */
export const HOOK_RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
/** A signature is remembered for twice the tolerance, so a replay inside it is caught. */
const SEEN_MS = 2 * SIGNATURE_TOLERANCE_SECONDS * 1000;
const HOOK_ID = /^ofh_[A-Za-z0-9_-]{24}$/;

const rateKey = (hookId: string, window: number) => `otterflo:hooks:rate:${hookId}:${window}`;
const seenKey = (hookId: string, signature: string) => `otterflo:hooks:seen:${hookId}:${signature}`;

/** 429 with how long to wait. */
export class HookRateLimited extends AppError {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
    details?: Record<string, unknown>,
  ) {
    super('rate_limited', message, 429, details);
  }
}

/** Seconds until the next midnight, UTC: when today's runs start again. */
export function secondsToUtcMidnight(now: Date = new Date()): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((midnight - now.getTime()) / 1000));
}

/** The first LIMITS.hookStoredBytes of a body, as text a person and an agent can read. */
export function payloadOf(body: Buffer, contentType: string | undefined): FiringPayload {
  const stored = body.subarray(0, LIMITS.hookStoredBytes);
  return {
    contentType: contentType ? contentType.slice(0, 200) : null,
    bytes: body.length,
    truncated: body.length > stored.length,
    // Anything that isn't UTF-8 becomes U+FFFD; NUL and half characters can't be stored.
    text: safeText(stored.toString('utf8')),
  };
}

/**
 * Incoming webhooks (contracts/automations.md, "Webhook"): `POST /v1/hooks/:hookId`, public,
 * proved by the signature alone. Rate-limited by hook; a signature is taken once.
 */
@Injectable()
export class AutomationHooksService {
  private readonly logger = new Logger(AutomationHooksService.name);
  private readonly kek: Buffer;

  constructor(
    @InjectRepository(Automation) private readonly automations: Repository<Automation>,
    private readonly redis: RedisService,
    private readonly firing: AutomationFiringService,
    @InjectEnv() env: Env,
  ) {
    this.kek = deriveWebhookSecretKek(env.BETTER_AUTH_SECRET);
  }

  async receive(hookId: string, headers: Record<string, string | string[] | undefined>, body: Buffer, now: Date = new Date()): Promise<HookAcceptedDto> {
    const missing = notFound('No automation has this hook.');
    if (!HOOK_ID.test(hookId)) throw missing;
    const automation = await this.automations.findOneBy({ hookId });
    if (!automation?.webhookSecretSealed || !automation.triggers.some((trigger) => trigger.kind === 'webhook')) throw missing;
    await this.countRequest(hookId);

    let secret: string;
    try {
      secret = openWebhookSecret(automation.webhookSecretSealed, this.kek, automation.id);
    } catch {
      this.logger.error(`The webhook secret of automation ${automation.id} can't be opened (BETTER_AUTH_SECRET changed?).`);
      throw unauthorized('The signature is not valid.');
    }
    const check = verifySignature(secret, headers[SIGNATURE_HEADER], body, now);
    // Never why: a wrong secret, an old timestamp and no header all look the same.
    if (!check.ok) throw unauthorized('The signature is not valid.');
    await this.takeSignature(hookId, check.signature);

    const trigger = automation.triggers.find((t) => t.kind === 'webhook')!;
    const contentType = headers['content-type'];
    const firing = await this.firing.fire({
      automation,
      kind: 'webhook',
      triggerId: trigger.id,
      receivedAt: now,
      payload: payloadOf(body, Array.isArray(contentType) ? contentType[0] : contentType),
    });
    if (!firing) throw unavailable('The webhook could not be recorded. Try again.');
    if (firing.status === 'skipped' && firing.reason === 'daily_limit') {
      throw new HookRateLimited(
        `This automation has started its ${automation.maxRunsPerDay} runs for today (UTC). It takes webhooks again from midnight, UTC.`,
        secondsToUtcMidnight(now),
        { details: { firingId: firing.id } },
      );
    }
    return { firingId: firing.id, status: firing.status, reason: firing.reason };
  }

  /** HOOK_RATE_LIMIT requests a minute per hook, counted in Redis by every API instance. */
  private async countRequest(hookId: string): Promise<void> {
    const window = Math.floor(Date.now() / RATE_WINDOW_MS);
    let count = 0;
    try {
      const results = await this.redis.client.multi().incr(rateKey(hookId, window)).pexpire(rateKey(hookId, window), RATE_WINDOW_MS).exec();
      count = Number(results?.[0]?.[1] ?? 0);
    } catch (error) {
      // The replay check needs Redis too, and refuses without it.
      this.logger.warn(`Could not count a request for hook ${hookId}: ${String(error)}`);
      return;
    }
    if (count > HOOK_RATE_LIMIT) {
      throw new HookRateLimited('Too many requests for this webhook. Try again in a minute.', Math.max(1, Math.ceil((RATE_WINDOW_MS - (Date.now() % RATE_WINDOW_MS)) / 1000)));
    }
  }

  /** A signature is taken once: the same one again is a replay (409). Without Redis, nothing is taken (503). */
  private async takeSignature(hookId: string, signature: string): Promise<void> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(seenKey(hookId, signature), '1', 'PX', SEEN_MS, 'NX');
    } catch (error) {
      this.logger.warn(`Could not check a webhook signature for replays: ${String(error)}`);
      throw unavailable("Otterflo can't check this delivery for replays right now. Try again in a moment.");
    }
    if (taken !== 'OK') throw conflict('This delivery was received already.');
  }
}

