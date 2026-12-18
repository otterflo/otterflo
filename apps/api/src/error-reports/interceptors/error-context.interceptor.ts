import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { errorContext } from '../lib/request-facts.js';
import { ErrorReportsService } from '../services/error-reports.service.js';

/**
 * While error tracking is on, each request's handler runs with its request at hand, so a report
 * made deep in a service (`ErrorReportsService.report`) knows the route's pattern and who asked.
 * Off, requests run exactly as they did.
 */
@Injectable()
export class ErrorContextInterceptor implements NestInterceptor {
  constructor(private readonly reports: ErrorReportsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.reports.enabled || context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    // The handler runs when the observable is subscribed to: inside the store, with all it awaits.
    return new Observable((subscriber) => errorContext.run({ req, reports: this.reports }, () => next.handle().subscribe(subscriber)));
  }
}
