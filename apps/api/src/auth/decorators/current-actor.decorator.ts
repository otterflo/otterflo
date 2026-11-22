import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { unauthorized } from '../../common/lib/errors.js';
import type { Actor, RequestWithActor } from '../lib/actor.js';

/** The authenticated caller. */
export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): Actor => {
  const actor = context.switchToHttp().getRequest<RequestWithActor>().actor;
  if (!actor) throw unauthorized();
  return actor;
});
