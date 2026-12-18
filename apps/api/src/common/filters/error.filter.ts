import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError, toErrorBody } from '../lib/errors.js';
import { LOG_METRICS, metricLine } from '../lib/log-metrics.js';

/** A request's method and path for a log line, its query string dropped: queries can carry tokens and codes. */
const logPath = (req: Pick<Request, 'originalUrl' | 'url'>) => (req.originalUrl ?? req.url ?? '').split('?')[0];

/**
 * The matched route's pattern (`/v1/chats/:chatId/messages`), never the path itself, whose parts can name files; for a
 * request no route matched, `(no route)`.
 */
export function routePattern(req: Pick<Request, 'route' | 'baseUrl'>): string {
  const path: unknown = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' ? `${req.baseUrl ?? ''}${path}` : '(no route)';
}

/** The error's class (`TypeError`, `QueryFailedError`), never its message. */
const errorClass = (exception: unknown) =>
  exception instanceof Error ? exception.constructor.name || exception.name || 'Error' : typeof exception;

/** Where an unhandled 5xx is reported when error tracking is on (error-reports' ErrorReportsService). */
export interface UnhandledErrorReports {
  unhandled(error: unknown, req: Request, status: number): void;
}

/** Every error leaves the API as `{ "error": { "code", "message" } }` with its HTTP status. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  constructor(private readonly reports: UnhandledErrorReports | null = null) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const body = toErrorBody(exception);

    // Deliberate 5xx answers (AppError, such as storage_unavailable) are logged where they arise.
    if (body.code === 'unavailable' && !(exception instanceof AppError)) {
      this.logger.warn(`${req.method} ${logPath(req)}: no database connection came free in time (503).`);
    } else if (body.status >= 500 && !(exception instanceof AppError)) {
      // Counted by the operator's API-errors alarm (contracts/product-api.md, "Log lines for alarms").
      this.logger.error(
        metricLine(LOG_METRICS.apiError, { event: 'api.error', method: req.method, route: routePattern(req), status: body.status, error: errorClass(exception) }),
      );
      this.logger.error(
        `${req.method} ${logPath(req)} failed`,
        exception instanceof Error ? exception.stack : String(exception),
      );
      // Error tracking, when it is on (contracts/product-api.md, "Error tracking"): ids and the route's pattern only.
      this.reports?.unhandled(exception, req, body.status);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(body.status).json({ error: { code: body.code, message: body.message, ...body.details } });
  }
}
