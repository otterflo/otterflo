import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { FetchError, type FetchPolicy, SafeFetcher } from '../../onboarding/lib/safe-fetch.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { CARD_MEDIA_FETCH_POLICY, type CardImage, cardImageUrls, ImageCache, imageTypeOf, MAX_IMAGE_BYTES } from '../lib/card-media.js';

/** Why an image can't be shown, as `details.reason` on a `400`. */
export type CardImageRefusal = 'private_address' | 'not_image' | 'too_large' | 'refused';

/**
 * Images on write cards, fetched by the API for the people who can see the card (contracts/plugins.md,
 * "Images on a card"). The card must be pending, the URL one of the images its preview shows, and
 * the caller someone who sees the card: the person it waits for, or a reader of its run it isn't
 * hidden from. Then the image comes through the fetch guard, as a PNG, JPEG, GIF or WebP by its
 * first bytes, at most 5 MB.
 */
@Injectable()
export class CardMediaService {
  private readonly logger = new Logger(CardMediaService.name);
  private readonly fetcher: SafeFetcher;
  private readonly cache = new ImageCache();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly runs: RunsService,
    @Inject(CARD_MEDIA_FETCH_POLICY) policy: FetchPolicy,
  ) {
    this.fetcher = new SafeFetcher(policy);
  }

  async image(actor: Actor, approvalId: string, url: string | undefined): Promise<CardImage> {
    const missing = notFound("This image isn't on a card waiting for an answer that you can see.");
    if (!isUuid(approvalId) || !url) throw missing;
    const rows: Array<{ id: string; run_id: string; requested_for: string; plugin: unknown }> = await this.db.query(
      `SELECT "id", "run_id", "requested_for", "plugin" FROM "approvals"
        WHERE "id" = $1 AND "status" = 'pending' AND "plugin" IS NOT NULL AND ("expires_at" IS NULL OR "expires_at" > now())`,
      [approvalId],
    );
    const card = rows[0];
    // Only a URL the card's own preview shows: never one from another card, or one made up.
    if (!card || !cardImageUrls(card.plugin).includes(url)) throw missing;
    if (!(await this.runs.approvalShownTo(actor, { id: card.id, runId: card.run_id, requestedFor: card.requested_for }))) throw missing;
    const kept = this.cache.get(url);
    if (kept) return kept;
    const image = await this.fetch(url);
    this.cache.set(url, image);
    return image;
  }

  private async fetch(url: string): Promise<CardImage> {
    let body: Buffer;
    try {
      body = (await this.fetcher.fetch(url, 'image')).body;
    } catch (error) {
      throw this.refusal(error, url);
    }
    const mediaType = imageTypeOf(body);
    if (!mediaType) throw refused('not_image', "It isn't a PNG, JPEG, GIF or WebP image, so the card shows its name instead.");
    return { bytes: body, mediaType };
  }

  private refusal(error: unknown, url: string): AppError {
    if (!(error instanceof FetchError)) {
      this.logger.warn(`A card's image could not be fetched: ${error instanceof Error ? error.message : String(error)}`);
      return unavailable("The image couldn't be fetched just now.");
    }
    switch (error.code) {
      case 'private_address':
        return refused('private_address', "It's on a private network, so Otterflo doesn't fetch it.");
      case 'too_large':
        return refused('too_large', `It's larger than ${MAX_IMAGE_BYTES / (1024 * 1024)} MB, so the card shows its name instead.`);
      case 'refused':
        // Not an image by its type, another port or scheme, or credentials in the address.
        return refused(/isn't an image/.test(error.message) ? 'not_image' : 'refused', error.message.replace(url, 'It'));
      default:
        // unreachable, timeout, too_many_redirects, http_error: the site, not the card.
        return unavailable(error.message.replace(url, 'The image'));
    }
  }
}

function refused(reason: CardImageRefusal, message: string): AppError {
  return invalid(message, { reason });
}
