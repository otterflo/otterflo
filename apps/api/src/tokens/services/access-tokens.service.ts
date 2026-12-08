import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { type ActingAgent, accessTokenClaims, type ItemGrant, type RootGrants } from '../lib/access-token.js';
import { signJwt } from '../lib/jwt.js';
import { SigningKeysService } from './signing-keys.service.js';

export interface MintedToken {
  token: string;
  expiresAt: Date;
}

/** Signs storage access tokens (contracts/access-token.md). */
@Injectable()
export class AccessTokensService {
  constructor(private readonly keys: SigningKeysService) {}

  async mint(input: {
    userId: string;
    name: string;
    workspaceId: string;
    roots: RootGrants;
    agent?: ActingAgent | null;
    /** The agent run the token is for (the `run` claim). */
    runId?: string | null;
    /** The device (the `dev` claim): the desktop app's labeled tokens only. */
    device?: string | null;
    /** Items others shared with the person (the `items` claim). */
    items?: readonly ItemGrant[] | null;
  }): Promise<MintedToken> {
    const key = await this.keys.signingKey();
    const claims = accessTokenClaims({ ...input, jti: randomUUID() });
    return { token: signJwt({ ...claims }, key), expiresAt: new Date(claims.exp * 1000) };
  }
}
