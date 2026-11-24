import type { Response } from 'express';

/**
 * Sends an image found on a website or dropped by a person. An SVG can carry script, so the
 * response is sandboxed: opened on its own it runs nothing, and its type is never sniffed.
 */
export function sendImage(res: Response, image: { bytes: Buffer; mediaType: string }, cacheControl: string): void {
  res.setHeader('Content-Type', image.mediaType);
  res.setHeader('Content-Length', String(image.bytes.length));
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', 'inline');
  res.status(200).end(image.bytes);
}
