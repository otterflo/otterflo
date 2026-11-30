// How the API's Postgres clients connect: Better Auth's pool, TypeORM's, the run events' reader and
// the migrations CLI. With a password, DATABASE_URL as it is. With IAM database auth (Amazon RDS
// and Aurora), the server's fields from DATABASE_URL and a token signed with the instance's AWS
// role for each new connection, in place of a password. Framework-free.
import { readFileSync } from 'node:fs';
import { Signer } from '@aws-sdk/rds-signer';

/** An RDS token works for 15 minutes. One is reused for 10, so a new connection never gets one about to end. */
export const IAM_TOKEN_REUSE_MS = 10 * 60_000;

/** IAM database auth, when it is on. */
export interface IamAuth {
  region: string;
}

/** Signs a fresh token for one database user. */
export type TokenSigner = (target: { host: string; port: number; user: string; region: string }) => () => Promise<string>;

/** TLS that checks the server: what both pg and TypeORM take. */
export interface VerifiedTls {
  rejectUnauthorized: true;
  /** The RDS certificate bundle, from `sslrootcert`. Unset: Node's own (and NODE_EXTRA_CA_CERTS). */
  ca?: string;
  /** `verify-ca`: the chain only, not the name. */
  checkServerIdentity?: () => undefined;
}

/** What a pg client or pool takes: the URL as it is, or the server's fields and a token per connection. */
export type PgConnection =
  | { connectionString: string }
  | { host: string; port: number; user: string; database: string; ssl: VerifiedTls; password: () => Promise<string> };

/** The settings IAM database auth reads (env.ts); null while it is off. */
export function iamAuthOf(env: { DATABASE_IAM_AUTH: boolean; DATABASE_IAM_REGION?: string; AWS_REGION?: string; AWS_DEFAULT_REGION?: string }): IamAuth | null {
  if (!env.DATABASE_IAM_AUTH) return null;
  const region = env.DATABASE_IAM_REGION ?? env.AWS_REGION ?? env.AWS_DEFAULT_REGION;
  if (!region) throw new Error('IAM database auth needs a region: DATABASE_IAM_REGION, or AWS_REGION');
  return { region };
}

/** The same settings from a raw environment, for the migrations CLI, which reads no other setting. */
export function iamAuthFromEnvironment(raw: Record<string, string | undefined>): IamAuth | null {
  const flag = (raw.DATABASE_IAM_AUTH ?? '').trim().toLowerCase();
  if (flag !== '' && flag !== 'true' && flag !== 'false') throw new Error('DATABASE_IAM_AUTH must be true or false');
  const value = (name: string) => raw[name]?.trim() || undefined;
  return iamAuthOf({
    DATABASE_IAM_AUTH: flag === 'true',
    DATABASE_IAM_REGION: value('DATABASE_IAM_REGION'),
    AWS_REGION: value('AWS_REGION'),
    AWS_DEFAULT_REGION: value('AWS_DEFAULT_REGION'),
  });
}

/** The RDS signer, with the default AWS credential chain (on EC2, the instance's role). */
export const rdsSigner: TokenSigner = ({ host, port, user, region }) => {
  const signer = new Signer({ hostname: host, port, username: user, region });
  return () => signer.getAuthToken();
};

/**
 * A password function that reuses a signed token for IAM_TOKEN_REUSE_MS, then signs a new one at the
 * next connection. Connections asking at once share one signing.
 */
export function reusedTokens(sign: () => Promise<string>, now: () => number = Date.now): () => Promise<string> {
  let current: { token: string; signedAt: number } | null = null;
  let signing: Promise<string> | null = null;
  return () => {
    if (current && now() - current.signedAt < IAM_TOKEN_REUSE_MS) return Promise.resolve(current.token);
    signing ??= (async () => {
      const signedAt = now();
      const token = await sign();
      current = { token, signedAt };
      return token;
    })().finally(() => {
      signing = null;
    });
    return signing;
  };
}

const IAM_SSL_MODES = new Set(['verify-full', 'verify-ca']);
const IAM_URL_PARAMETERS = new Set(['sslmode', 'sslrootcert']);

/**
 * How to reach DATABASE_URL. Without IAM, the URL as it is. With it, the URL names the server, the
 * user and the database, and no password; TLS that checks the server is required, since the token
 * goes as the password: `sslmode=verify-full` (the default) or `verify-ca`, with the RDS certificate
 * bundle in `sslrootcert` (a file) or in NODE_EXTRA_CA_CERTS. Errors never repeat the URL.
 */
export function pgConnection(url: string, iam: IamAuth | null, sign: TokenSigner = rdsSigner): PgConnection {
  if (!iam) return { connectionString: url };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('DATABASE_URL is not a postgres:// URL');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new Error('DATABASE_URL is not a postgres:// URL');
  if (parsed.password) throw new Error('DATABASE_URL has a password, but DATABASE_IAM_AUTH is on: leave the password out, the token takes its place');
  const user = decodeURIComponent(parsed.username);
  if (!user) throw new Error('DATABASE_URL names no user: IAM database auth signs its token for one');
  const host = parsed.hostname.replace(/^\[(.+)\]$/, '$1');
  if (!host) throw new Error('DATABASE_URL names no host');
  const port = parsed.port ? Number(parsed.port) : 5432;
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || user;
  const unknown = [...parsed.searchParams.keys()].filter((key) => !IAM_URL_PARAMETERS.has(key));
  if (unknown.length) throw new Error(`With IAM database auth, DATABASE_URL takes only sslmode and sslrootcert, not ${unknown.join(', ')}`);
  const sslmode = parsed.searchParams.get('sslmode') ?? 'verify-full';
  if (!IAM_SSL_MODES.has(sslmode)) throw new Error(`IAM database auth sends a token as the password, so DATABASE_URL needs sslmode=verify-full or verify-ca, not ${sslmode}`);
  const rootCert = parsed.searchParams.get('sslrootcert');
  let ca: string | undefined;
  if (rootCert) {
    try {
      ca = readFileSync(rootCert, 'utf8');
    } catch (error) {
      throw new Error(`DATABASE_URL's sslrootcert can't be read (${(error as NodeJS.ErrnoException).code ?? 'unreadable'})`);
    }
  }
  const ssl: VerifiedTls = {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
    ...(sslmode === 'verify-ca' ? { checkServerIdentity: () => undefined } : {}),
  };
  return { host, port, user, database, ssl, password: reusedTokens(sign({ host, port, user, region: iam.region })) };
}
