import { describe, expect, it } from 'vitest';
import { nameRule, words } from '../name-rules.js';

const kindOf = (column: string, table?: string) => nameRule(column, table).kind;

/** Expects each name to come out as `kind`, naming the column when one doesn't. */
function expectAll(kind: 'secret' | 'personal' | 'plain', columns: string[], table?: string) {
  const wrong = columns.filter((column) => kindOf(column, table) !== kind).map((column) => `${column} → ${kindOf(column, table)}`);
  expect(wrong, `${kind}${table ? ` in ${table}` : ''}`).toEqual([]);
}

describe('reading a column name', () => {
  it('splits snake_case, camelCase, acronyms and spaces into words', () => {
    expect(words('firstName')).toEqual(['first', 'name']);
    expect(words('first_name')).toEqual(['first', 'name']);
    expect(words('First Name')).toEqual(['first', 'name']);
    expect(words('APIKey')).toEqual(['api', 'key']);
    expect(words('userEmailAddress')).toEqual(['user', 'email', 'address']);
    expect(words('billing-email')).toEqual(['billing', 'email']);
  });

  it('splits glued words, drops version and number suffixes, and keeps ipv4 and 2fa', () => {
    expect(words('firstname')).toEqual(['first', 'name']);
    expect(words('apikey')).toEqual(['api', 'key']);
    expect(words('dateofbirth')).toEqual(['date', 'of', 'birth']);
    expect(words('address2')).toEqual(['address']);
    expect(words('address_line_1')).toEqual(['address', 'line']);
    expect(words('password_v2')).toEqual(['password']);
    expect(words('ipv4')).toEqual(['ipv4']);
    expect(words('2fa_code')).toEqual(['2fa', 'code']);
    expect(words('e_mail')).toEqual(['email']);
  });
});

describe('secrets: hidden for every audience', () => {
  it('hides passwords, keys, tokens, sessions and their hashes', () => {
    expectAll('secret', [
      'password',
      'passwd',
      'pwd',
      'pass',
      'pass_word',
      'passphrase',
      'passcode',
      'password_hash',
      'passwordHash',
      'hashed_password',
      'encrypted_password',
      'password_digest',
      'password_salt',
      'password_hint',
      'new_password',
      'smtp_password',
      'salt',
      'hash',
      'md5_hash',
      'email_hash',
      'api_key',
      'apiKey',
      'APIKey',
      'apikey',
      'x_api_key',
      'api_keys',
      'api_secret',
      'access_key',
      'aws_access_key_id',
      'aws_secret_access_key',
      'private_key',
      'private_key_pem',
      'secret_key_base',
      'signing_key',
      'encryption_key',
      'license_key',
      'ssh_key',
      'secret',
      'client_secret',
      'webhook_secret',
      'secret_answer',
      'security_answer',
      'token',
      'tokens',
      'access_token',
      'accessToken',
      'refresh_token',
      'id_token',
      'auth_token',
      'authentication_token',
      'csrf_token',
      'reset_password_token',
      'password_reset_token',
      'confirmation_token',
      'remember_token',
      'unlock_token',
      'invitation_token',
      'bearer_token',
      'card_token',
      'token_hash',
      'token_digest',
      'cache_token',
      'session',
      'sessions',
      'session_id',
      'sessionId',
      'session_key',
      'session_token',
      'session_data',
      'session_payload',
      'cookie',
      'cookies',
      'jwt',
      'otp',
      'otp_code',
      'otp_secret',
      'otp_backup_codes',
      'totp_secret',
      'mfa_secret',
      '2fa_code',
      'two_factor_recovery_codes',
      'recovery_codes',
      'backup_codes',
      'verification_code',
      'auth_code',
      'access_code',
      'credentials',
      'credential_id',
      'cvv',
      'cvv2',
      'cvc',
      'security_code',
      'pin_code',
      'seed_phrase',
      'mnemonic',
      'auth_data',
      'authData',
      'authorization_header',
    ]);
  });

  it('keeps an id after a secret hidden: it may be the credential itself', () => {
    expectAll('secret', ['session_id', 'token_id', 'api_key_id', 'credential_id', 'aws_access_key_id']);
  });

  it('hides the value columns of tables that hold secrets', () => {
    expect(kindOf('key', 'api_keys')).toBe('secret');
    expect(kindOf('value', 'secrets')).toBe('secret');
    expect(kindOf('value', 'oauth_tokens')).toBe('secret');
    expect(kindOf('data', 'sessions')).toBe('secret');
    expect(kindOf('id', 'sessions')).toBe('secret');
    expect(kindOf('data', 'credentials')).toBe('secret');
    // The same columns elsewhere, and the other columns of those tables, are plain.
    expect(kindOf('key', 'settings')).toBe('plain');
    expect(kindOf('value', 'translation_keys')).toBe('plain');
    expect(kindOf('id', 'api_keys')).toBe('plain');
    expect(kindOf('name', 'api_keys')).toBe('plain');
    expect(kindOf('user_id', 'sessions')).toBe('plain');
    expect(kindOf('expires_at', 'sessions')).toBe('plain');
  });
});

describe('near misses: about a secret, not the secret', () => {
  it('reads whole words only', () => {
    expectAll('plain', ['tokenizer', 'tokenizer_version', 'hashtag', 'hashtags', 'passwordless', 'passenger_count', 'bypass_cache', 'compass_heading', 'saltwater', 'keyboard_layout', 'monkey', 'author_id', 'authored_at', 'authority', 'sessionize']);
  });

  it('counts, sizes and times', () => {
    expectAll('plain', [
      'session_count',
      'session_duration',
      'avg_session_length',
      'session_started_at',
      'last_session_at',
      'token_count',
      'token_limit',
      'tokens_used',
      'tokens_left',
      'tokens_per_second',
      'token_expires_at',
      'refresh_token_expires_at',
      'password_length',
      'password_changed_at',
      'password_expires_at',
      'password_reset_sent_at',
      'reset_password_sent_at',
      'verification_code_sent_at',
      'otp_sent_at',
      'otp_attempts',
      'salt_rounds',
      'hash_tag_count',
      'api_key_last_used_at',
      'pass_count',
      'pass_rate',
    ]);
  });

  it('counts before a plural, and what models count tokens by', () => {
    expectAll('plain', ['max_tokens', 'num_sessions', 'total_tokens', 'number_of_sessions', 'n_tokens', 'daily_sessions', 'input_tokens', 'output_tokens', 'prompt_tokens', 'completion_tokens', 'cached_tokens', 'reasoning_tokens']);
    // Not a count of a plural: still a secret.
    expectAll('secret', ['unique_session_id', 'max_password']);
  });

  it('flags, settings, kinds and labels', () => {
    expectAll('plain', [
      'has_password',
      'is_secret',
      'uses_token',
      'needs_mfa',
      'password_set',
      'mfa_enabled',
      'mfa_method',
      'otp_required_for_login',
      'token_type',
      'credential_type',
      'cookie_consent',
      'password_policy',
      'password_strength',
      'api_key_name',
      'api_key_prefix',
      'api_key_last4',
      'token_last4',
      'secret_name',
      'session_state',
      'ssh_key_fingerprint',
      'token_version',
    ]);
  });

  it('who or what it belongs to', () => {
    expectAll('plain', ['session_user_id', 'token_client_id', 'session_device', 'session_user_agent']);
  });

  it('tells a checksum from a credential by what the hash is of', () => {
    expectAll('plain', ['commit_hash', 'git_commit_hash', 'file_hash', 'content_hash', 'image_hash', 'block_hash', 'tx_hash', 'row_hash']);
    expectAll('secret', ['hash', 'password_hash', 'md5_hash', 'pin_hash']);
  });

  it('a secret followed by personal data is that personal data', () => {
    expect(nameRule('session_ip')).toEqual({ kind: 'personal', mask: 'full', reason: 'Looks like an IP address' });
    expect(nameRule('token_email').mask).toBe('email');
    expect(kindOf('otp_phone')).toBe('personal');
    // The other way around, the secret wins.
    expect(kindOf('email_password')).toBe('secret');
    expect(kindOf('phone_otp')).toBe('secret');
  });

  it('keeps an unknown word after a secret a secret', () => {
    expectAll('secret', ['session_payload', 'token_blob', 'secret_sauce', 'pass_fail', 'password_reset']);
  });

  it('leaves keys that are not credentials alone', () => {
    expectAll('plain', ['key', 'keys', 'primary_key', 'public_key', 'ssh_public_key', 'cache_key', 'idempotency_key', 'sort_key', 'object_key', 'translation_key']);
  });
});

describe('personal data: masked for team audiences', () => {
  const masks = (columns: Array<[string, string]>, table?: string) => {
    const wrong = columns.filter(([column, mask]) => {
      const rule = nameRule(column, table);
      return rule.kind !== 'personal' || rule.mask !== mask;
    });
    expect(wrong.map(([column]) => `${column} → ${JSON.stringify(nameRule(column, table))}`)).toEqual([]);
  };

  it('masks emails, phones, cards and names with their own masks', () => {
    masks([
      ['email', 'email'],
      ['emails', 'email'],
      ['e_mail', 'email'],
      ['billing_email', 'email'],
      ['emailAddress', 'email'],
      ['email_address', 'email'],
      ['user_email', 'email'],
      ['contact_email', 'email'],
      ['requester_email', 'email'],
      ['unconfirmed_email', 'email'],
      ['email_id', 'email'],
      ['mail', 'email'],
      ['cc_emails', 'email'],
      ['phone', 'phone'],
      ['phone_number', 'phone'],
      ['phoneNumber', 'phone'],
      ['home_phone', 'phone'],
      ['mobile', 'phone'],
      ['mobile_number', 'phone'],
      ['cell_phone', 'phone'],
      ['cellphone', 'phone'],
      ['telephone', 'phone'],
      ['fax', 'phone'],
      ['phone2', 'phone'],
      ['card_number', 'card'],
      ['credit_card', 'card'],
      ['cc_number', 'card'],
      ['pan', 'card'],
      ['first_name', 'name'],
      ['firstName', 'name'],
      ['lastname', 'name'],
      ['full_name', 'name'],
      ['surname', 'name'],
      ['username', 'name'],
      ['user_name', 'name'],
      ['display_name', 'name'],
      ['nickname', 'name'],
      ['contact_name', 'name'],
      ['customer_name', 'name'],
      ['created_by_name', 'name'],
      ['ship_to_name', 'name'],
      ['card_holder_name', 'name'],
      ['name_first', 'name'],
    ]);
  });

  it('masks identity numbers, dates of birth, addresses and IP addresses in full', () => {
    masks([
      ['ssn', 'full'],
      ['social_security_number', 'full'],
      ['tax_id', 'full'],
      ['vat_number', 'full'],
      ['national_id', 'full'],
      ['passport', 'full'],
      ['passport_number', 'full'],
      ['driver_license_number', 'full'],
      ['iban', 'full'],
      ['bank_account_number', 'full'],
      ['routing_number', 'full'],
      ['date_of_birth', 'full'],
      ['dob', 'full'],
      ['birthdate', 'full'],
      ['birthday', 'full'],
      ['birth_year', 'full'],
      ['address', 'full'],
      ['street_address', 'full'],
      ['address_line_1', 'full'],
      ['address2', 'full'],
      ['billing_address', 'full'],
      ['zip', 'full'],
      ['zip_code', 'full'],
      ['zipcode', 'full'],
      ['postal_code', 'full'],
      ['postcode', 'full'],
      ['mac_address', 'full'],
      ['ip', 'full'],
      ['ip_address', 'full'],
      ['ipv4', 'full'],
      ['last_sign_in_ip', 'full'],
      ['remote_ip', 'full'],
    ]);
    expect(nameRule('ip_address').reason).toBe('Looks like an IP address');
    expect(nameRule('date_of_birth').reason).toBe('Looks like a date of birth');
  });

  it('leaves plain what is about personal data, or refers to it', () => {
    expectAll('plain', [
      'email_verified',
      'email_verified_at',
      'email_count',
      'emails_sent_count',
      'email_opt_in',
      'unique_emails',
      'is_email_verified',
      'email_domain',
      'phone_verified',
      'phone_type',
      'phone_country_code',
      'phone_id',
      'address_id',
      'address_type',
      'address_verified',
      'card_id',
      'card_last4',
      'card_brand',
      'card_exp_month',
      'card_country',
      'ip_country',
      'tax_rate',
      'vat_rate',
      'passport_expiry',
      'mobile_app_version',
      'is_mobile',
    ]);
  });

  it('reads `name` by the word before it, and leaves file and table names plain', () => {
    expectAll('plain', ['filename', 'file_name', 'table_name', 'column_name', 'schema_name', 'product_name', 'company_name', 'hostname', 'host_name', 'domain_name', 'event_name', 'name_updated_at', 'name_length', 'has_name']);
  });

  it("reads a bare `name` as a person's unless the table holds things", () => {
    for (const table of ['users', 'customers', 'crm_contacts', 'patients', 'clinics', 'employees', 'members', 'accounts', 'xyz']) {
      expect(nameRule('name', table), table).toMatchObject({ kind: 'personal', mask: 'name' });
    }
    expect(nameRule('name')).toMatchObject({ kind: 'personal', mask: 'name' });
    expect(kindOf('name_en', 'people')).toBe('personal');
    for (const table of ['products', 'plans', 'product_categories', 'tags', 'teams', 'companies', 'workspaces', 'projects', 'statuses', 'countries', 'api_keys', 'feature_flags', 'branches']) {
      expect(kindOf('name', table), table).toBe('plain');
    }
    expect(kindOf('names', 'tags')).toBe('plain');
  });

  it('lets a secret win over personal data, and the last personal term win over the others', () => {
    expect(kindOf('email_hash')).toBe('secret');
    expect(nameRule('card_holder_name').mask).toBe('name');
    expect(nameRule('billing_email').mask).toBe('email');
    expect(nameRule('home_address_phone').mask).toBe('phone');
  });
});

describe('plain columns', () => {
  it('leaves ordinary columns visible', () => {
    expectAll('plain', ['id', 'account_id', 'user_id', 'customer_id', 'contact_id', 'plan', 'seats', 'created_at', 'status', 'amount_cents', 'title', 'company_domain', 'country', 'city', 'industry', 'mrr_cents', 'zipper_size', 'tip_amount', 'shipping_cost', 'user_agent', 'subject', 'priority', 'properties', 'currency', 'number', 'license', 'seed', 'digest', 'checksum', 'signature', 'pin', 'code', 'promo_code']);
  });

  it('gives plain columns no reason and the full mask', () => {
    expect(nameRule('plan')).toEqual({ kind: 'plain', mask: 'full', reason: null });
    expect(nameRule('')).toEqual({ kind: 'plain', mask: 'full', reason: null });
  });
});
