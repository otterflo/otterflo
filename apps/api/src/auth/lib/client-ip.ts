import type { NextFunction, Request, Response } from 'express';

/**
 * The client address as Express resolved it with TRUST_PROXY, for Better Auth's rate limits
 * and session records. Set on every request (any incoming value is overwritten), so TRUST_PROXY
 * is the one setting that decides which forwarded addresses are believed.
 */
export const CLIENT_IP_HEADER = 'x-otterflo-client-ip';

export function clientIpMiddleware(req: Request, _res: Response, next: NextFunction): void {
  if (req.ip) req.headers[CLIENT_IP_HEADER] = req.ip;
  else delete req.headers[CLIENT_IP_HEADER];
  next();
}
