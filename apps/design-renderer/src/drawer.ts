// What the server asks of a renderer, so the server's tests can fake one without a browser.
import type { RenderRequest } from './request.js';

export interface RenderedImage {
  id: string;
  /** The image's size in pixels. */
  width: number;
  height: number;
  bytes: Buffer;
}

/** A PDF's `pages` is its page count. */
export type RenderResult = { kind: 'images'; images: RenderedImage[] } | { kind: 'pdf'; bytes: Buffer; pages: number };

export interface Drawer {
  render(request: RenderRequest, signal: AbortSignal): Promise<RenderResult>;
  close(): Promise<void>;
}

/** A request the call itself got wrong, found while drawing (an element that isn't there): a 400. */
export class DrawError extends Error {}

/** A paged PDF with more pages than the limit: a 413. */
export class TooManyPages extends Error {}
