import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { invalid, unavailable } from '../../common/lib/errors.js';
import { deriveRendererKey, mintRenderToken } from '../lib/renderer-auth.js';

/** `POST /render`'s body (contracts/design.md, "Screenshots and export"). */
export interface RenderCall {
  artboards: Array<{ id: string; html: string; width: number; height: number | null; oid?: string }>;
  /** By asset name, base64. */
  assets: Record<string, string>;
  fonts: Array<{ family: string; weight: string; style: 'normal' | 'italic'; base64: string }>;
  css: string;
  format: 'png' | 'jpeg' | 'pdf';
  scale: number;
  /** The longest side of each image, in pixels. */
  maxSide?: number;
  /** A paged PDF of one artboard, for documents (contracts/documents.md, "The renderer's paged PDFs"). */
  page?: { size: 'letter' | 'a4'; margin: number };
}

export interface RenderedImage {
  id: string;
  width: number;
  height: number;
  bytes: Buffer;
}

/** The renderer's own limit on a call's body. */
export const MAX_RENDER_BODY_BYTES = 64 * 1024 * 1024;
/** The renderer stops a call after 30 s; the API waits a little longer for its answer. */
const WAIT_MS = 35_000;

/**
 * The design renderer (apps/design-renderer), reached on its internal network only. Each call
 * carries a token signed with a key derived from the service token, never the token itself.
 */
@Injectable()
export class DesignRendererClient {
  private readonly logger = new Logger(DesignRendererClient.name);
  private readonly url: string | null;
  private readonly key: Buffer;

  constructor(@InjectEnv() env: Env) {
    this.url = env.DESIGN_RENDERER_URL ?? null;
    this.key = deriveRendererKey(env.STORAGE_SERVICE_TOKEN);
  }

  get configured(): boolean {
    return this.url !== null;
  }

  async images(call: Omit<RenderCall, 'format'> & { format: 'png' | 'jpeg' }): Promise<RenderedImage[]> {
    const response = await this.post(call);
    const body = (await response.json()) as { images?: Array<{ id: string; width: number; height: number; base64: string }> };
    if (!Array.isArray(body.images)) throw unavailable('The design renderer answered something else. Try again.');
    return body.images.map((image) => ({ id: image.id, width: image.width, height: image.height, bytes: Buffer.from(image.base64, 'base64') }));
  }

  async pdf(call: Omit<RenderCall, 'format' | 'maxSide'>): Promise<Buffer> {
    const response = await this.post({ ...call, format: 'pdf' });
    return Buffer.from(await response.arrayBuffer());
  }

  /**
   * A document's HTML printed across pages of a size (contracts/documents.md, "The renderer's
   * paged PDFs"), with the page count when the renderer gives it.
   */
  async printPdf(input: { html: string; css: string; page: { size: 'letter' | 'a4'; margin: number } }): Promise<{ bytes: Buffer; pages: number | null }> {
    const response = await this.post({
      artboards: [{ id: 'document', html: input.html, width: 816 - 2 * input.page.margin, height: null }],
      assets: {},
      fonts: [],
      css: input.css,
      format: 'pdf',
      scale: 1,
      page: input.page,
    });
    const pages = Number(response.headers.get('x-otterflo-pages'));
    return { bytes: Buffer.from(await response.arrayBuffer()), pages: Number.isInteger(pages) && pages > 0 ? pages : null };
  }

  private async post(call: RenderCall): Promise<Response> {
    if (!this.url) throw unavailable('Design rendering isn’t set up on this server (DESIGN_RENDERER_URL). SVG exports still work.');
    const body = JSON.stringify(call);
    if (Buffer.byteLength(body) > MAX_RENDER_BODY_BYTES) throw invalid('This design is too large to draw at once: export fewer artboards, or smaller assets.');
    let response: Response;
    try {
      response = await fetch(`${this.url}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${mintRenderToken(this.key)}` },
        body,
        signal: AbortSignal.timeout(WAIT_MS),
      });
    } catch (error) {
      this.logger.warn(`The design renderer can't be reached: ${error instanceof Error ? error.message : String(error)}`);
      throw unavailable('The design renderer can’t be reached. Try again shortly.');
    }
    if (response.ok) return response;
    const answer = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    const message = answer?.error?.message ?? `The design renderer answered ${response.status}.`;
    if (response.status === 400 || response.status === 413) throw invalid(message);
    if (response.status === 401) {
      this.logger.error('The design renderer refused the API: its RENDERER_KEY must be derived from this STORAGE_SERVICE_TOKEN.');
      throw unavailable('The design renderer isn’t set up to take calls from this server.');
    }
    if (response.status === 503) throw unavailable('The design renderer is busy. Try again shortly.');
    if (response.status === 504) throw unavailable('Drawing the design took longer than 30 seconds. Try fewer artboards, or a smaller scale.');
    throw unavailable(message);
  }
}
