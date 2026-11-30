import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError, toErrorBody } from '../lib/errors.js';

/** A request's method and path for a log line, its query string dropped: queries can carry tokens and codes. */
const logPath = (req: Pick<Request, 'originalUrl' | 'url'>) => (req.originalUrl ?? req.url ?? '').split('?')[0];

/** Every error leaves the API as `{ "error": { "code", "message" } }` with its HTTP status. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const body = toErrorBody(exception);

    // Deliberate 5xx answers (AppError, such as storage_unavailable) are logged where they arise.
    if (body.code === 'unavailable' && !(exception instanceof AppError)) {
      this.logger.warn(`${req.method} ${logPath(req)}: no database connection came free in time (503).`);
    } else if (body.status >= 500 && !(exception instanceof AppError)) {
      this.logger.error(
        `${req.method} ${logPath(req)} failed`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(body.status).json({ error: { code: body.code, message: body.message, ...body.details } });
  }
}
