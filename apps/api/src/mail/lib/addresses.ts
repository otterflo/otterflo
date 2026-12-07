// The deployment's own addresses (contracts/product-api.md, "Reply-To"): where replies to its
// emails go, and the inbox people's feedback reaches. Framework-free.
import type { Env } from '../../config/lib/env.js';

type Addresses = Pick<Env, 'MAIL_REPLY_TO' | 'SUPPORT_EMAIL' | 'ALERTS_EMAIL'>;

/** The support inbox: SUPPORT_EMAIL, else the operator's alerts address; null with neither. */
export function supportInbox(env: Addresses): string | null {
  return env.SUPPORT_EMAIL ?? env.ALERTS_EMAIL ?? null;
}

/** The Reply-To of every email: MAIL_REPLY_TO, else the support inbox; null when none is set. */
export function replyTo(env: Addresses): string | null {
  return env.MAIL_REPLY_TO ?? supportInbox(env);
}
