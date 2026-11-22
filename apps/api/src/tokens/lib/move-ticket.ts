// Move tickets: contracts/access-token.md, "Move tickets". A ticket lets the storage service
// move one node into another share root. Framework-free.
import { TOKEN_ISSUER } from './access-token.js';

/** Not the access tokens' audience, so neither works as the other. */
export const MOVE_TICKET_AUDIENCE = 'otterflo-storage:move';
/** Tickets live 2 minutes. */
export const MOVE_TICKET_TTL_SECONDS = 120;

export interface MoveTicketClaims {
  iss: typeof TOKEN_ISSUER;
  aud: typeof MOVE_TICKET_AUDIENCE;
  /** The person; the storage service checks it against the access token's `sub`. */
  sub: string;
  ws: string;
  /** The node to move. */
  node: string;
  /** The share root it is in now. */
  fromRoot: string;
  /** The folder it moves into, and that folder's share root. */
  to: string;
  toRoot: string;
  iat: number;
  exp: number;
  jti: string;
}

export function moveTicketClaims(input: {
  userId: string;
  workspaceId: string;
  nodeId: string;
  fromRoot: string;
  parentId: string;
  toRoot: string;
  jti: string;
  now?: number;
}): MoveTicketClaims {
  const iat = input.now ?? Math.floor(Date.now() / 1000);
  return {
    iss: TOKEN_ISSUER,
    aud: MOVE_TICKET_AUDIENCE,
    sub: input.userId,
    ws: input.workspaceId,
    node: input.nodeId,
    fromRoot: input.fromRoot,
    to: input.parentId,
    toRoot: input.toRoot,
    iat,
    exp: iat + MOVE_TICKET_TTL_SECONDS,
    jti: input.jti,
  };
}
