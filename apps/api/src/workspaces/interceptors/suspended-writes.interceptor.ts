import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ALLOWED_WHILE_SUSPENDED } from '../decorators/allowed-while-suspended.decorator.js';
import { writeContext, writeContextFor } from '../lib/suspended-writes.js';

/**
 * Runs each signed-in request's handler with its WriteContext, so WorkspaceAccessService refuses
 * a change to a suspended workspace wherever the handler asks for the caller's membership
 * (contracts/product-api.md, "Suspended workspaces"). Requests without a caller (the runner's,
 * webhooks, MCP, which refuses its tool calls itself) run as they are.
 */
@Injectable()
export class SuspendedWritesInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request & { actor?: unknown }>();
    if (!req.actor) return next.handle();
    const allowed = !!this.reflector.getAllAndOverride<boolean>(ALLOWED_WHILE_SUSPENDED, [context.getHandler(), context.getClass()]);
    const store = writeContextFor(req.method, allowed);
    // The handler runs when the observable is subscribed to: inside the store, with all it awaits.
    // Whatever it fails with after a refusal (a 404 a service made of it), the refusal is the answer.
    return new Observable((subscriber) => writeContext.run(store, () => next.handle().subscribe(subscriber))).pipe(
      catchError((error: unknown) => throwError(() => store.refusal ?? error)),
    );
  }
}
