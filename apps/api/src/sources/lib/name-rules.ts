// What a column's name says it holds (contracts/data-sources.md, "Name rules"): a secret, personal
// data, or neither. Names only, never values. When a name is unclear the rules err toward hiding:
// an unknown word after a secret keeps it a secret. Framework-free.
import type { Mask } from './source-types.js';

export type NameKind = 'secret' | 'personal' | 'plain';

/** The kinds of personal data, each with its mask and reason. */
type PersonalKind = 'email' | 'ip' | 'phone' | 'card' | 'identity' | 'birth' | 'address' | 'name';

export interface NameRule {
  kind: NameKind;
  mask: Mask;
  /** Why, for the screen: "Looks like a secret". Null for plain columns. */
  reason: string | null;
}

const PLAIN: NameRule = { kind: 'plain', mask: 'full', reason: null };
const SECRET: NameRule = { kind: 'secret', mask: 'full', reason: 'Looks like a secret' };

const PERSONAL: Record<PersonalKind, NameRule> = {
  email: { kind: 'personal', mask: 'email', reason: 'Looks like an email address' },
  ip: { kind: 'personal', mask: 'full', reason: 'Looks like an IP address' },
  phone: { kind: 'personal', mask: 'phone', reason: 'Looks like a phone number' },
  card: { kind: 'personal', mask: 'card', reason: 'Looks like a card number' },
  identity: { kind: 'personal', mask: 'full', reason: 'Looks like an identity or account number' },
  birth: { kind: 'personal', mask: 'full', reason: 'Looks like a date of birth' },
  address: { kind: 'personal', mask: 'full', reason: 'Looks like an address' },
  name: { kind: 'personal', mask: 'name', reason: 'Looks like a person’s name' },
};

// --- words ---------------------------------------------------------------------------------------

/** Glued words, split: `firstname` is ["first", "name"]. */
const GLUED: Record<string, string[]> = {
  firstname: ['first', 'name'],
  lastname: ['last', 'name'],
  fullname: ['full', 'name'],
  middlename: ['middle', 'name'],
  maidenname: ['maiden', 'name'],
  givenname: ['given', 'name'],
  familyname: ['family', 'name'],
  nickname: ['nick', 'name'],
  username: ['user', 'name'],
  displayname: ['display', 'name'],
  fname: ['first', 'name'],
  lname: ['last', 'name'],
  emailaddress: ['email', 'address'],
  emailaddr: ['email', 'address'],
  mailaddress: ['email', 'address'],
  phonenumber: ['phone', 'number'],
  phoneno: ['phone', 'number'],
  mobilenumber: ['mobile', 'number'],
  mobilephone: ['mobile', 'phone'],
  cellphone: ['cell', 'phone'],
  faxnumber: ['fax', 'number'],
  zipcode: ['zip', 'code'],
  postcode: ['post', 'code'],
  postalcode: ['postal', 'code'],
  streetaddress: ['street', 'address'],
  homeaddress: ['home', 'address'],
  billingaddress: ['billing', 'address'],
  shippingaddress: ['shipping', 'address'],
  ipaddress: ['ip', 'address'],
  ipaddr: ['ip', 'address'],
  macaddress: ['mac', 'address'],
  dateofbirth: ['date', 'of', 'birth'],
  birthdate: ['birth', 'date'],
  birthday: ['birth', 'day'],
  birthplace: ['birth', 'place'],
  creditcard: ['credit', 'card'],
  cardnumber: ['card', 'number'],
  ccnumber: ['cc', 'number'],
  ccnum: ['cc', 'number'],
  apikey: ['api', 'key'],
  apisecret: ['api', 'secret'],
  apitoken: ['api', 'token'],
  accesskey: ['access', 'key'],
  secretkey: ['secret', 'key'],
  privatekey: ['private', 'key'],
  accesstoken: ['access', 'token'],
  refreshtoken: ['refresh', 'token'],
  authtoken: ['auth', 'token'],
  idtoken: ['id', 'token'],
  sessionid: ['session', 'id'],
  sessionkey: ['session', 'key'],
  sessiontoken: ['session', 'token'],
  passwordhash: ['password', 'hash'],
  passwordsalt: ['password', 'salt'],
  hashedpassword: ['hashed', 'password'],
  encryptedpassword: ['encrypted', 'password'],
  clientsecret: ['client', 'secret'],
  otpsecret: ['otp', 'secret'],
  taxid: ['tax', 'id'],
  vatid: ['vat', 'id'],
  nationalid: ['national', 'id'],
  passportnumber: ['passport', 'number'],
  driverlicense: ['driver', 'license'],
  driverslicense: ['drivers', 'license'],
  accountnumber: ['account', 'number'],
  routingnumber: ['routing', 'number'],
  sortcode: ['sort', 'code'],
  seedphrase: ['seed', 'phrase'],
  pincode: ['pin', 'code'],
  onetimecode: ['one', 'time', 'code'],
  onetime: ['one', 'time'],
};

/** Words whose digits are part of them: `ipv4` isn't `ipv` with a 4. */
const KEEP_DIGITS = new Set(['ipv4', 'ipv6', '2fa']);

/**
 * A column's name as lower-case words: `firstName`, `first_name`, `First Name` and `firstname`
 * are ["first", "name"]; `APIKey` is ["api", "key"]. Version and number suffixes go
 * (`address2`, `password_v2`), and `e_mail` is one word.
 */
export function words(column: string): string[] {
  const raw = column
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const word of raw) {
    // A version or a number on its own says nothing: `password_v2`, `phone_1`.
    if (/^\d+$/.test(word) || /^v\d+$/.test(word)) continue;
    const stripped = KEEP_DIGITS.has(word) ? word : word.replace(/(?<=[a-z])\d+$/, '');
    out.push(...(GLUED[stripped] ?? [stripped]));
  }
  // `e_mail` and `e-mail`.
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i] === 'e' && out[i + 1] === 'mail') out.splice(i, 2, 'email');
  }
  return out;
}

/** The word, or its plural: `token` matches `tokens`, `address` matches `addresses`. */
const same = (word: string, term: string) => word === term || word === `${term}s` || word === `${term}es` || (term.endsWith('y') && word === `${term.slice(0, -1)}ies`);

// --- terms ---------------------------------------------------------------------------------------

interface Term {
  words: string[];
  kind: 'secret' | PersonalKind;
  /** `pass` is a password only as a name's first word. */
  firstOnly?: boolean;
  /** `mobile` is a phone number only as the whole name. */
  alone?: boolean;
}

const secret = (...list: string[]): Term[] => list.map((term) => ({ words: term.split(' '), kind: 'secret' as const }));
const personal = (kind: PersonalKind, ...list: string[]): Term[] => list.map((term) => ({ words: term.split(' '), kind }));

const TERMS: Term[] = [
  ...secret('password', 'passwd', 'pwd', 'passphrase', 'passcode', 'secret', 'token', 'salt', 'hash', 'session', 'cookie', 'jwt', 'bearer'),
  ...secret('otp', 'totp', 'hotp', 'mfa', '2fa', 'tfa', 'credential', 'mnemonic', 'cvv', 'cvc'),
  ...secret('api key', 'access key', 'private key', 'secret key', 'signing key', 'encryption key', 'decryption key', 'master key', 'license key'),
  ...secret('auth key', 'hmac key', 'ssh key', 'app key', 'consumer key', 'recovery key'),
  ...secret('auth code', 'authorization code', 'access code', 'verification code', 'confirmation code', 'reset code', 'recovery code', 'backup code'),
  ...secret('security code', 'pin code', 'pin number', 'one time code', 'seed phrase', 'recovery phrase', 'security answer'),
  ...secret('auth data', 'auth header', 'authorization header'),
  { words: ['pass'], kind: 'secret', firstOnly: true },
  { words: ['mobile'], kind: 'phone', alone: true },
  ...personal('email', 'email', 'mail', 'email address'),
  ...personal('ip', 'ip', 'ipv4', 'ipv6', 'ip address'),
  ...personal('phone', 'phone', 'telephone', 'tel', 'fax', 'msisdn', 'mobile number', 'mobile phone', 'mobile no', 'cell phone', 'cell number'),
  ...personal('phone', 'sms number', 'contact number'),
  ...personal('card', 'card', 'credit card', 'pan', 'cc'),
  ...personal('identity', 'ssn', 'social security', 'passport', 'iban', 'nin', 'ein', 'tax id', 'tax number', 'tax no', 'national id'),
  ...personal('identity', 'national number', 'national insurance', 'vat id', 'vat number', 'vat no', 'driver license', 'drivers license'),
  ...personal('identity', 'driving license', 'license number', 'id number', 'bank account', 'account number', 'routing number', 'sort code'),
  ...personal('birth', 'dob', 'date of birth', 'place of birth', 'birth date', 'birth day', 'birth year', 'birth month', 'birth place', 'birth'),
  ...personal('address', 'address', 'addr', 'street', 'zip', 'zip code', 'postal', 'postal code', 'post code', 'address line'),
  // `name` is read on its own below ("A person's name").
  { words: ['surname'], kind: 'name' },
  { words: ['forename'], kind: 'name' },
];
// Longest first, so `api key` wins over nothing and `email address` over `address`.
TERMS.sort((a, b) => b.words.length - a.words.length);

/**
 * Words after a term that say the column is about it rather than it: `session_count`,
 * `token_expires_at`, `email_verified`, `api_key_name`. Not `id`, `number`, `code`, `key`,
 * `value`, `data` or `hash`, which can be the thing itself.
 */
const DESCRIBES = new Set([
  // counts and sizes
  'count', 'cnt', 'total', 'used', 'usage', 'remaining', 'left', 'limit', 'max', 'min', 'avg', 'average', 'sum', 'quota', 'budget',
  'estimate', 'estimated', 'length', 'len', 'size', 'chars', 'characters', 'duration', 'seconds', 'secs', 'sec', 'ms', 'millis',
  'milliseconds', 'minutes', 'mins', 'hours', 'hrs', 'days', 'weeks', 'ttl', 'timeout', 'lifetime', 'age', 'rate', 'ratio', 'percent',
  'pct', 'percentage', 'score', 'rank', 'rounds', 'cost', 'iterations', 'attempts', 'retries', 'tries', 'failures', 'errors', 'version',
  'ver', 'seq', 'index', 'position', 'per', 'fingerprint',
  // times
  'at', 'on', 'date', 'time', 'timestamp', 'ts', 'datetime', 'expires', 'expire', 'expiry', 'expiration', 'expired', 'expiring', 'exp',
  'issued', 'created', 'updated', 'changed', 'modified', 'rotated', 'revoked', 'refreshed', 'last', 'since', 'until', 'started', 'start',
  'ended', 'end', 'sent', 'received', 'requested', 'verified', 'verification', 'confirmed', 'confirmation', 'accepted', 'generated',
  'scheduled', 'valid', 'validity', 'invalid', 'day', 'month', 'year',
  // flags and settings
  'enabled', 'disabled', 'required', 'set', 'active', 'inactive', 'enforced', 'allowed', 'locked', 'present', 'exists', 'pending', 'opt',
  'optin', 'optout', 'opted', 'consent', 'consented', 'subscribed', 'unsubscribed', 'bounced', 'bounce', 'preference', 'settings',
  'setting', 'policy', 'policies', 'strength', 'complexity', 'rule', 'rules', 'flag', 'flags', 'status', 'state', 'mode',
  // kinds and labels
  'type', 'types', 'kind', 'category', 'format', 'algorithm', 'algo', 'method', 'scheme', 'provider', 'issuer', 'purpose', 'label',
  'name', 'names', 'description', 'desc', 'title', 'prefix', 'suffix', 'tag', 'tags', 'domain', 'country', 'region', 'locale', 'language',
  'timezone', 'brand', 'network',
  // who or what it belongs to
  'user', 'users', 'owner', 'creator', 'client', 'device', 'agent', 'workspace', 'team', 'org', 'tenant', 'project',
]);

/** A count before a plural term: `max_tokens`, `num_sessions`, `unique_emails` (not `unique_session_id`). */
const COUNTS = new Set(['max', 'min', 'num', 'total', 'count', 'cnt', 'avg', 'average', 'sum', 'n', 'nb', 'qty', 'quantity', 'daily', 'weekly', 'monthly', 'hourly', 'yearly', 'unique']);

/** What models count tokens by: `input_tokens`, `cached_tokens` (plural: `cache_token` stays a secret). */
const TOKEN_COUNTS = new Set(['input', 'output', 'prompt', 'completion', 'cached', 'cache', 'reasoning', 'context', 'embedding', 'billed']);

/** A yes-or-no first word: `has_password`, `is_secret`. */
const YES_OR_NO = new Set(['is', 'has', 'have', 'had', 'can', 'should', 'needs', 'need', 'must', 'was', 'were', 'allow', 'allows', 'use', 'uses', 'require', 'requires', 'enable', 'disable', 'force', 'no', 'show', 'hide', 'skip', 'want', 'wants', 'did', 'does', 'will', 'may']);

/** What a hash can be of without being a credential: `commit_hash`, `file_hash`. */
const CONTENT = new Set([
  'commit', 'git', 'file', 'content', 'blob', 'object', 'image', 'document', 'doc', 'block', 'tx', 'txn', 'transaction', 'tree', 'revision',
  'rev', 'source', 'asset', 'url', 'dedup', 'dedupe', 'row', 'record', 'data', 'checksum', 'etag', 'merkle', 'parent', 'head', 'build',
  'artifact', 'package', 'layer', 'manifest', 'chunk', 'page', 'query', 'schema', 'config', 'state', 'event', 'payload', 'media', 'video',
]);

/** Kinds whose `id` after them is a reference to another row: `address_id`, `card_id`. */
const ID_IS_A_REFERENCE = new Set<string>(['address', 'phone', 'card', 'ip', 'name']);

/** Words before `name` that make it a person's. */
const PERSON = new Set([
  'first', 'last', 'full', 'given', 'family', 'middle', 'maiden', 'nick', 'preferred', 'legal', 'real', 'birth', 'display', 'user',
  'contact', 'person', 'customer', 'client', 'owner', 'author', 'sender', 'recipient', 'receiver', 'billing', 'shipping', 'holder',
  'cardholder', 'employee', 'member', 'patient', 'guest', 'driver', 'parent', 'guardian', 'spouse', 'beneficiary', 'signer', 'applicant',
  'student', 'teacher', 'buyer', 'attendee', 'passenger', 'traveler', 'lead', 'prospect', 'candidate', 'doctor', 'physician', 'manager',
  'rep', 'assignee', 'reporter', 'reviewer', 'approver', 'creator', 'requester', 'subscriber', 'donor', 'by', 'to', 'friend', 'emergency',
  'next', 'kin', 'account', 'holders',
]);

/** Tables whose rows are things, so a bare `name` in them isn't a person's (singular forms). */
const THINGS = new Set([
  'product', 'plan', 'item', 'sku', 'category', 'tag', 'label', 'team', 'group', 'org', 'organization', 'company', 'workspace', 'project',
  'repo', 'repository', 'branch', 'feature', 'flag', 'role', 'permission', 'setting', 'config', 'country', 'city', 'region', 'state',
  'currency', 'language', 'locale', 'timezone', 'store', 'shop', 'warehouse', 'venue', 'event', 'campaign', 'channel', 'integration',
  'plugin', 'app', 'application', 'service', 'job', 'task', 'queue', 'pipeline', 'stage', 'status', 'type', 'kind', 'template', 'report',
  'dashboard', 'metric', 'file', 'folder', 'document', 'table', 'column', 'schema', 'database', 'migration', 'brand', 'vendor', 'supplier',
  'merchant', 'course', 'lesson', 'module', 'section', 'page', 'collection', 'list', 'board', 'webhook', 'endpoint', 'api', 'price',
  'discount', 'coupon', 'promotion', 'skill', 'tool', 'model', 'environment', 'cluster', 'server', 'host', 'domain', 'zone', 'bucket',
  'topic', 'segment', 'cohort', 'experiment', 'variant', 'asset', 'attribute', 'option', 'field', 'property', 'resource', 'workflow',
  'rule', 'policy', 'game', 'movie', 'song', 'album', 'book', 'recipe', 'ingredient', 'menu', 'dish', 'room', 'building', 'site',
  'office', 'department', 'unit', 'token', 'key', 'secret', 'session', 'credential', 'webhook', 'route', 'step', 'milestone', 'release',
  'version', 'package', 'library', 'dataset', 'source', 'destination', 'connector', 'provider', 'carrier', 'airline', 'airport',
  'station', 'route', 'region', 'district', 'neighborhood', 'facility', 'location', 'brand', 'genre', 'artist', 'publisher', 'agent',
]);

/** In a table of secrets (`api_keys`, `tokens`, `sessions`), the columns that hold the thing itself. */
const SECRET_TABLE_COLUMNS = new Set(['key', 'value', 'val', 'data', 'payload', 'blob', 'raw', 'content', 'body', 'secret', 'hash', 'digest', 'code', 'plaintext', 'ciphertext', 'encrypted']);

/** A plural word as its singular: `categories` is `category`, `addresses` is `address`. */
function singular(word: string): string {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(sses|uses|xes|ches|shes)$/.test(word) && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  return word;
}

/** Whether a word, or its singular, is in the set: `products`, `statuses`, `cookies`. */
const among = (set: ReadonlySet<string>, word: string | undefined) =>
  word !== undefined && (set.has(word) || set.has(singular(word)) || (word.endsWith('s') && set.has(word.slice(0, -1))));

/** A term at `at`, if the words there match it. */
function termAt(parts: string[], at: number): Term | null {
  for (const term of TERMS) {
    if (at + term.words.length > parts.length) continue;
    if (term.firstOnly && at !== 0) continue;
    if (term.alone && parts.length !== term.words.length) continue;
    const last = term.words.length - 1;
    if (term.words.every((word, i) => (i === last ? same(parts[at + i]!, word) : parts[at + i] === word))) return term;
  }
  return null;
}

interface Found {
  kind: 'secret' | PersonalKind;
  /** Where the term ends (its last word's index): the rightmost personal term wins. */
  at: number;
  /** Something around it says the column is about it, not it: `session_count`, `has_password`. */
  about: boolean;
}

/** Whether the words around a term at `start`..`end` say the column is about it, not it. */
function aboutIt(parts: string[], start: number, end: number, kind: Found['kind'], plural: boolean): boolean {
  if (start > 0 && YES_OR_NO.has(parts[0]!)) return true;
  const before = parts.slice(0, start);
  if (plural) {
    if (before.some((word) => COUNTS.has(word))) return true;
    // "number of sessions", "count of tokens".
    if (before.some((word, i) => (word === 'number' || word === 'no' || word === 'count') && before[i + 1] === 'of')) return true;
    if (parts[end - 1] === 'tokens' && before.some((word) => TOKEN_COUNTS.has(word))) return true;
  }
  // `commit_hash`, `file_hash`: a checksum, not a credential.
  if (kind === 'secret' && same(parts[start]!, 'hash') && start > 0 && CONTENT.has(parts[start - 1]!)) return true;
  for (const word of parts.slice(end)) {
    if (DESCRIBES.has(word)) return true;
    if ((word === 'id' || word === 'ids' || word === 'uuid' || word === 'ref') && ID_IS_A_REFERENCE.has(kind)) return true;
  }
  return false;
}

/** Each `name` word, and whether the column is about it rather than a person's name. */
function names(parts: string[], table: string | undefined): Found[] {
  const found: Found[] = [];
  parts.forEach((word, i) => {
    if (!same(word, 'name')) return;
    const before = parts[i - 1];
    const after = parts.slice(i + 1);
    let person: boolean;
    if (before !== undefined && !YES_OR_NO.has(before) && !COUNTS.has(before)) {
      // `first_name`, `created_by_name`; `file_name`, `table_name` aren't people.
      person = PERSON.has(before);
    } else if (after.some((next) => PERSON.has(next))) {
      // `name_first`, `name_last`.
      person = true;
    } else if (after.some((next) => DESCRIBES.has(next) || next === 'id')) {
      // `name_updated_at`, `name_length`.
      person = false;
    } else {
      // A bare `name`: a person's, unless its table holds things.
      person = !among(THINGS, table ? words(table).at(-1) : undefined);
    }
    found.push({ kind: 'name', at: i, about: !person || aboutIt(parts, i, i + 1, 'name', word !== 'name') });
  });
  return found;
}

/**
 * What a column's name says it holds: a secret (hidden for everyone), personal data (masked for
 * team audiences, hidden for the default audience) or neither (visible). `table` is the column's
 * table: a bare `name` in a table of things isn't a person's, and `value` in a table of tokens is
 * a token.
 */
export function nameRule(column: string, table?: string): NameRule {
  const parts = words(column);
  if (!parts.length) return PLAIN;

  // A table of secrets: the column that holds the thing itself (`api_keys.key`, `sessions.data`).
  if (table && parts.length === 1 && nameRule(table).kind === 'secret') {
    if (SECRET_TABLE_COLUMNS.has(parts[0]!)) return SECRET;
    // The session's id is often its cookie.
    if (singular(words(table).at(-1) ?? '') === 'session' && (parts[0] === 'id' || parts[0] === 'sid')) return SECRET;
  }

  const found: Found[] = [];
  for (let i = 0; i < parts.length; ) {
    const term = termAt(parts, i);
    if (!term) {
      i++;
      continue;
    }
    const end = i + term.words.length;
    const plural = parts[end - 1] !== term.words.at(-1);
    found.push({ kind: term.kind, at: end - 1, about: aboutIt(parts, i, end, term.kind, plural) });
    i = end;
  }
  // A secret followed by personal data is about that value: `session_ip`, `token_email`.
  for (const [index, item] of found.entries()) {
    if (item.kind === 'secret' && !item.about && found.slice(index + 1).some((later) => later.kind !== 'secret' && !later.about)) item.about = true;
  }
  found.push(...names(parts, table));

  const held = found.filter((item) => !item.about);
  if (held.some((item) => item.kind === 'secret')) return SECRET;
  // Between personal kinds, the last term wins: `card_holder_name` is a name, `billing_email` an email.
  const last = held.sort((a, b) => a.at - b.at).at(-1);
  return last && last.kind !== 'secret' ? PERSONAL[last.kind] : PLAIN;
}
