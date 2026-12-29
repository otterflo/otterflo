// Tells a request that never left from one whose answer was lost: only the first is surely not done.
// Framework-free.

/** A certificate that was turned down: the connection ends before anything is sent on it. */
const CERTIFICATE = /^(?:ERR_TLS_CERT|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT|UNABLE_TO_(?:GET_ISSUER|VERIFY_LEAF))/;

/**
 * Whether a request failed because no connection was ever made: the name wasn't found, the
 * connection was refused or timed out, the certificate was turned down. Looks through what `fetch`
 * wraps (`cause`) and an address tried several ways (`errors`: all of them). When in doubt, false.
 */
export function neverConnected(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 4) return false;
  const { code, syscall, cause, errors } = error as { code?: unknown; syscall?: unknown; cause?: unknown; errors?: unknown };
  // The same codes can come from a connection that was made and then lost (`syscall: 'read'`).
  if (syscall === 'connect' || syscall === 'getaddrinfo') return true;
  if (typeof code === 'string' && (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EAI_AGAIN' || CERTIFICATE.test(code))) return true;
  if (Array.isArray(errors) && errors.length) return errors.every((one) => neverConnected(one, depth + 1));
  return neverConnected(cause, depth + 1);
}
