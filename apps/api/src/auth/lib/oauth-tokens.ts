// Google sign-in's tokens at rest (contracts/product-api.md, "Auth"). Better Auth's
// `account.encryptOAuthTokens` encrypts the access and refresh tokens it stores, with its secret;
// it stores the id token as Google gave it. This encrypts the id token the same way, so all three
// are encrypted. Nothing in Otterflo reads them back. Framework-free.
import { symmetricEncrypt } from 'better-auth/crypto';

/** Better Auth's secret: the string, or its versioned keys when `BETTER_AUTH_SECRETS` rotates them. */
export type SecretConfig = Parameters<typeof symmetricEncrypt>[0]['key'];

/**
 * Whether a stored token is Better Auth's ciphertext: a versioned envelope (`$ba$<n>$…`) or bare
 * hex, as its own `decryptOAuthToken` tells them. Google's tokens are never hex (they hold dots
 * and slashes), so a plain one is never taken for ciphertext.
 */
export function looksEncrypted(token: string): boolean {
  return token.startsWith('$ba$') || (token.length % 2 === 0 && /^[0-9a-f]+$/i.test(token));
}

/** The id token to store: encrypted, unless it is empty or already encrypted. */
export async function sealIdToken(token: string | null | undefined, key: SecretConfig): Promise<string | null | undefined> {
  if (!token || looksEncrypted(token)) return token;
  return symmetricEncrypt({ key, data: token });
}
