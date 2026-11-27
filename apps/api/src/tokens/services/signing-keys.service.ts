import { createPrivateKey, type KeyObject } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, IsNull, MoreThan } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { TOKEN_LEEWAY_SECONDS, TOKEN_TTL_SECONDS } from '../lib/access-token.js';
import { SigningKey } from '../entities/signing-key.entity.js';
import { generateSigningKeyPair, type JwkSet } from '../lib/jwt.js';
import { deriveKeyEncryptionKey, openPrivateKey, sealPrivateKey } from '../lib/key-crypto.js';

export interface ActiveSigningKey {
  kid: string;
  privateKey: KeyObject;
}

/** Serializes key creation across instances (pg_advisory_xact_lock). */
const KEY_LOCK = 0x6f66_6b31; // "ofk1"
/** How long a signing instance trusts its cached key before checking for a newer one. */
const REFRESH_MS = 60_000;
/** A retired key stays in the JWK Set until every token it signed has expired. */
const RETIRED_GRACE_SECONDS = TOKEN_TTL_SECONDS + TOKEN_LEEWAY_SECONDS + 60;

/**
 * The Ed25519 keys that sign storage access tokens. The first key is created on boot;
 * `rotate()` adds a new key and retires the old one, which stays in the JWK Set for a grace
 * period. A key that can't be decrypted (BETTER_AUTH_SECRET changed) is retired and replaced.
 */
@Injectable()
export class SigningKeysService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SigningKeysService.name);
  private readonly kek: Buffer;
  private active: (ActiveSigningKey & { loadedAt: number }) | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() env: Env,
  ) {
    this.kek = deriveKeyEncryptionKey(env.BETTER_AUTH_SECRET);
  }

  async onApplicationBootstrap(): Promise<void> {
    const key = await this.ensureActiveKey();
    this.logger.log(`Signing storage tokens with key ${key.kid}`);
  }

  /** The key to sign with now. */
  async signingKey(): Promise<ActiveSigningKey> {
    if (this.active && Date.now() - this.active.loadedAt < REFRESH_MS) return this.active;
    return this.ensureActiveKey();
  }

  /** Loads the newest usable key, creating one if there is none. */
  ensureActiveKey(): Promise<ActiveSigningKey> {
    return this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [KEY_LOCK]);
      const key = (await this.newestUsableKey(tx)) ?? (await this.createKey(tx));
      this.active = { ...key, loadedAt: Date.now() };
      return key;
    });
  }

  /** Adds a new signing key and retires the current ones. Returns the new key id. */
  rotate(): Promise<string> {
    return this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [KEY_LOCK]);
      await tx.update(SigningKey, { retiredAt: IsNull() }, { retiredAt: new Date() });
      const key = await this.createKey(tx);
      this.active = { ...key, loadedAt: Date.now() };
      return key.kid;
    });
  }

  /** The JWK Set: every active key, and retired keys whose tokens may still be valid. */
  async jwks(): Promise<JwkSet> {
    const cutoff = new Date(Date.now() - RETIRED_GRACE_SECONDS * 1000);
    const keys = await this.dataSource.getRepository(SigningKey).find({
      where: [{ retiredAt: IsNull() }, { retiredAt: MoreThan(cutoff) }],
      order: { createdAt: 'DESC' },
    });
    return {
      keys: keys.map((key) => ({ ...key.publicKey, kid: key.id, alg: 'EdDSA' as const, use: 'sig' as const })),
    };
  }

  private async newestUsableKey(tx: EntityManager): Promise<ActiveSigningKey | null> {
    const keys = await tx.find(SigningKey, { where: { retiredAt: IsNull() }, order: { createdAt: 'DESC' } });
    for (const key of keys) {
      try {
        const der = openPrivateKey(key.privateKey, this.kek, key.id);
        return { kid: key.id, privateKey: createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }) };
      } catch {
        this.logger.warn(`Signing key ${key.id} can't be decrypted (was BETTER_AUTH_SECRET changed?); retiring it`);
        await tx.update(SigningKey, { id: key.id }, { retiredAt: new Date() });
      }
    }
    return null;
  }

  private async createKey(tx: EntityManager): Promise<ActiveSigningKey> {
    const { kid, privateKey, publicJwk } = generateSigningKeyPair();
    const der = privateKey.export({ format: 'der', type: 'pkcs8' });
    await tx.insert(SigningKey, {
      id: kid,
      algorithm: 'EdDSA',
      publicKey: publicJwk,
      privateKey: sealPrivateKey(der, this.kek, kid),
    });
    this.logger.log(`Created signing key ${kid}`);
    return { kid, privateKey };
  }
}
