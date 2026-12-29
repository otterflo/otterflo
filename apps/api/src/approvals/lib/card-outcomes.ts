// What became of a write to an app account or a custom plugin (contracts/plugins.md, "What became of
// it"): whether its card still waits, is on its way, went out whole or in part, or didn't, and why
// in one plain sentence. The card says how it was answered; its call in the actions log says how
// that went. The sentences are ours, by our own codes: what a provider answered, an account's name
// or the note kept with a card can hold an address or a key, so none of them is ever in one.
// Framework-free.
import type { Approval } from '../entities/approval.entity.js';
import { codeMayBeDone } from '../../plugins/lib/lost-answers.js';
import { isWriteCard, replacedByOf } from './write-cards.js';

export const OUTCOME_STATES = ['waiting', 'sending', 'sent', 'partly', 'failed', 'denied', 'expired', 'canceled'] as const;
export type OutcomeState = (typeof OUTCOME_STATES)[number];

export interface CardOutcome {
  state: OutcomeState;
  /** Since when it is so. */
  at: Date;
  reason: string | null;
  /** Nobody can tell whether it went out (`failed`), or whether all of it did (`partly`): only its answer is missing. Left out when it is known. */
  unsure?: true;
}

/** What is read of a card. */
export type OutcomeCard = Pick<Approval, 'tool' | 'status' | 'message' | 'plugin' | 'createdAt' | 'decidedAt' | 'expiresAt'>;

/** What is read of its call in the actions log (`plugin_calls`). */
export interface CardCall {
  outcome: string;
  errorCode: string | null;
  finishedAt: Date | null;
}

/** Who takes an approved call does so within seconds. After this long nobody will: its server stopped, and it is never taken later (`claim`). */
export const NOT_TAKEN_MINUTES = 10;
/** Longer than the longest batch takes, with the wait for a slow answer after it. */
export const STILL_SENDING_MINUTES = 45;

/** Why, by our own code, after "It didn't go out: ". */
const WHY = new Map(
  Object.entries({
    account_needs_reconnect: 'the account needs to be connected again.',
    auth_failed: 'the account needs to be connected again.',
    missing_capability: "the account isn't allowed to do this.",
    account_rate_limited: 'the app limits this account for now.',
    rate_limited: 'too much went out at once.',
    plan_limit: "this server's plan has used its plugin calls for the month.",
    service_off: 'plugins are off on this server.',
    off: 'plugins are off on this server.',
    cloud_unreachable: "Otterflo Cloud can't be reached.",
    not_linked: "this server isn't linked to Otterflo Cloud any more.",
    instance_revoked: "this server isn't linked to Otterflo Cloud any more.",
    unauthorized: "this server isn't linked to Otterflo Cloud any more.",
    invalid: "the app couldn't take what was in it.",
    bad_input: "the app couldn't take what was in it.",
    not_found: "what it was for isn't there any more.",
    folder_not_found: "the mail folder it was for isn't there any more.",
    mail_unreachable: "the mail server can't be reached.",
    mail_busy: 'the mail server turns sign-ins away for now.',
    recipients_rejected: 'the mail server refused the addresses.',
    too_large: 'it is larger than the mail server takes.',
    message_rejected: 'the mail server refused it.',
    append_refused: 'the mail server refused the change.',
    move_refused: 'the mail server refused the change.',
    flags_refused: 'the mail server refused the change.',
    plugin_unreachable: "the plugin's server can't be reached.",
    tool_error: 'the plugin answered with an error.',
    tool_error_partly: 'the plugin answered with an error.',
    task_team: "by then, not everyone on the task's team could use the account.",
    no_longer_allowed: 'by then, the account or its rule no longer let it.',
    too_big: 'it was too big to keep once its agent had stopped waiting.',
    workspace_suspended: 'the workspace is suspended.',
  }),
);
export const REASON_CODES: readonly string[] = [...WHY.keys()];
/** Where it reads differently when some of it went out. */
const WHY_PARTLY = new Map([['recipients_rejected', 'the mail server refused some of the addresses.']]);
const CANT_TELL = {
  all: "We can't tell whether it went out. Check the account before you send it again.",
  partly: "We can't tell whether all of it went out. Check the account before you send the rest again.",
};
/** An email's copy is filed once the mail server has answered, so the Sent folder can miss one that went out and whose answer was lost. */
const CANT_TELL_EMAIL = {
  all: "We can't tell whether it went out. It may have, even if the Sent folder doesn't show it.",
  partly: "We can't tell whether all of it went out. One more may have than the Sent folder shows.",
};

function whyNot(code: string | null, partly: boolean, email = false): Pick<CardOutcome, 'reason' | 'unsure'> {
  if (codeMayBeDone(code)) return { reason: (email ? CANT_TELL_EMAIL : CANT_TELL)[partly ? 'partly' : 'all'], unsure: true };
  const why = (partly ? WHY_PARTLY.get(code ?? '') : undefined) ?? WHY.get(code ?? '');
  const what = partly ? "Some of it didn't go out" : "It didn't go out";
  return { reason: why ? `${what}: ${why}` : `${what}.` };
}

const after = (from: Date, minutes: number): Date => new Date(from.getTime() + minutes * 60_000);

/** What became of a card's write; null for a card that is none, and for an answered one whose call is no longer kept (90 days). */
export function outcomeOf(card: OutcomeCard, call: CardCall | null, now = Date.now()): CardOutcome | null {
  if (!isWriteCard(card)) return null;
  const decidedAt = card.decidedAt ?? card.createdAt;
  switch (card.status) {
    case 'pending':
      return card.expiresAt && card.expiresAt.getTime() <= now ? { state: 'expired', at: card.expiresAt, reason: null } : { state: 'waiting', at: card.createdAt, reason: null };
    case 'denied':
      return { state: 'denied', at: decidedAt, reason: null };
    case 'expired':
      return { state: 'expired', at: decidedAt, ...(card.plugin?.tooBig === true ? whyNot('too_big', false) : { reason: null }) };
    case 'canceled':
      return { state: 'canceled', at: decidedAt, reason: closedReason(card) };
    case 'allowed':
      return call && sentOutcome(decidedAt, call, now, isEmail(card.plugin));
  }
}

/** Why a card was closed without an answer. */
function closedReason(card: OutcomeCard): string {
  if (replacedByOf(card.plugin)) return "It didn't go out: a newer version took its place.";
  // Closed with its account or its rule, which left a note; or its run had ended before it was kept.
  return card.message ? "It didn't go out: the account can't be used for it any more." : "It didn't go out: its agent had stopped by then.";
}

/** An email from a mailbox that sends through its own mail server. */
function isEmail(plugin: OutcomeCard['plugin']): boolean {
  const card = plugin as { account?: { provider?: unknown }; ability?: { id?: unknown } } | null;
  return card?.account?.provider === 'imap' && card.ability?.id === 'send';
}

/** How an approved call went. */
function sentOutcome(decidedAt: Date, call: CardCall, now: number, email: boolean): CardOutcome {
  const { outcome, errorCode } = call;
  if (outcome === 'waiting' || outcome === 'running') {
    const taken = outcome === 'running';
    const until = after(decidedAt, taken ? STILL_SENDING_MINUTES : NOT_TAKEN_MINUTES);
    if (until.getTime() > now) return { state: 'sending', at: decidedAt, reason: null };
    return { state: 'failed', at: until, ...whyNot(taken ? 'unsure' : null, false, email) };
  }
  const at = call.finishedAt ?? decidedAt;
  if (outcome === 'canceled') return { state: 'canceled', at, ...whyNot(errorCode, false) };
  if (outcome !== 'ran' && outcome !== 'allowed') return { state: 'failed', at, ...whyNot(outcome === 'failed' ? errorCode : null, false, email) };
  if (!errorCode) return { state: 'sent', at, reason: null };
  // A custom plugin that answered only errors did none of it, though its call counts as one that ran.
  if (errorCode === 'tool_error') return { state: 'failed', at, ...whyNot(errorCode, false) };
  return { state: 'partly', at, ...whyNot(errorCode, true, email) };
}
