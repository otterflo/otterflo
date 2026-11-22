import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { unauthorized } from '../common/errors.js';
import type { ActingAgent } from '../tokens/access-token.js';

/** The workspace API key a request authenticated with. */
export interface ApiKeyContext {
  id: string;
  name: string;
  /** A key works in this workspace only. */
  workspaceId: string;
}

/** The agent run a run token belongs to (MCP only). */
export interface RunContext {
  id: string;
  /** The agent working for the person, recorded as "<agent> for <person>". */
  agent: ActingAgent;
}

/** Who is calling: a person with a session cookie, or a person's workspace API key. */
export interface Actor {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  /** The key, or for a run token the run (`run:<id>`, named after its agent). */
  apiKey: ApiKeyContext | null;
  /** The session's active workspace (cookie sessions), or the key's workspace. */
  activeWorkspaceId: string | null;
  /** Set when an agent run calls with its run token. */
  run?: RunContext | null;
}

export interface RequestWithActor extends Request {
  actor?: Actor;
}

/** The person's display name, as recorded on versions and messages. */
export function displayName(actor: Pick<Actor, 'name' | 'email'>): string {
  return actor.name?.trim() || actor.email;
}

/**
 * Requests made with an API key outside MCP (scripts) are attributed to the key, so the
 * storage service shows "<key name> for <person>".
 */
export function actorAgent(actor: Actor): ActingAgent | null {
  if (actor.run) return actor.run.agent;
  return actor.apiKey ? { id: 'api-key', name: actor.apiKey.name } : null;
}

export const IS_PUBLIC = 'otterflo:public';

/** Skips authentication for a route or controller. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The authenticated caller. */
export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): Actor => {
  const actor = context.switchToHttp().getRequest<RequestWithActor>().actor;
  if (!actor) throw unauthorized();
  return actor;
});
