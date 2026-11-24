// The raw body of webhook requests (contracts/automations.md, "Webhook"). Framework-free: plain
// Express middleware, registered in app.setup.ts before any other body parser.
import express, { type NextFunction, type Request, type Response } from 'express';
import { toErrorBody } from '../../common/lib/errors.js';

/**
 * Reads the body as it was sent, whatever its type, into `req.body` (a Buffer), so the signature
 * can be checked over the exact bytes. Later parsers see the request as read and leave it. A
 * body over `limit` answers 413 in the API's error shape.
 */
export function hookBodyParser(limit: number) {
  const parse = express.raw({ type: () => true, limit });
  return (req: Request, res: Response, next: NextFunction): void => {
    parse(req, res, (error?: unknown) => {
      if (!error) {
        next();
        return;
      }
      const { status, code, message } = toErrorBody(error);
      res.status(status).json({ error: { code, message } });
    });
  };
}
