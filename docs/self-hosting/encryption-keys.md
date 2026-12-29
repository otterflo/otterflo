# Encryption keys

The API keeps some values encrypted in its database, and signs some tokens it hands out. With `ENCRYPTION_KEYS` set, those keys come from a keyring of their own, apart from `BETTER_AUTH_SECRET`, so either can be rotated without the other. Unset, everything works as it always has: sealed and signed with keys derived from `BETTER_AUTH_SECRET`.

## What the keyring covers

Sealed in the database (AES-256-GCM, each value bound to its row):

- workspace secrets
- model providers' API keys
- data sources' passwords
- routines' webhook secrets
- the Otterflo Cloud link's key and events secret, and a link in progress
- mail accounts' passwords, and connect flows in progress
- people's own GitHub accounts' access and refresh tokens
- custom plugins' sign-ins (their tokens or keys), sign-ins in progress, and a server's client secret when it handed one out
- the private keys of the storage tokens' signing keys

Signed (HMAC): run tokens (`ofr_…`), the GitHub install link's state, and the MCP server's approval cards. The design data cache in Redis is sealed with it too, and so are the cursors History's pages end with.

Better Auth's own keys stay on `BETTER_AUTH_SECRET`: sessions, Google's and Microsoft's stored sign-in tokens and the agent connections' signing keys. Better Auth rotates those itself with `BETTER_AUTH_SECRETS`, a list of `<version>:<secret>` entries, newest first.

People's connected accounts at Otterflo Cloud are tied to an owner tag the API keeps in its database (`plugin_owner_tags`), so no key rotation touches them. Tags made before that table keep their value: the API stores them when it starts.

## The setting

`ENCRYPTION_KEYS` is a comma-separated list of `kid:key` entries, newest first. A kid is 1 to 40 letters, digits, `_` or `-`; a key is 32 random bytes in base64. The first key seals and signs; every key opens and verifies. A bad entry stops the API at start, naming the entry, never its value.

Make a key:

```sh
printf 'k1:%s\n' "$(openssl rand -base64 32)"
```

On AWS, an entry may instead be `kid:kms:<ciphertext>`: a 32-byte key wrapped by AWS KMS with the encryption context `purpose=otterflo-encryption-key,kid=<kid>`, unwrapped once when the API starts, so the key never sits in a file or an environment. The API's role needs `kms:Decrypt` on the KMS key, with that purpose. `ENCRYPTION_KMS_KEY_ID` (optional) pins the KMS key the entries must have been made under; the region is `AWS_REGION` (else `AWS_DEFAULT_REGION`). To make one:

```sh
aws kms generate-data-key-without-plaintext --key-id alias/otterflo/encryption-keys --key-spec AES_256 --encryption-context purpose=otterflo-encryption-key,kid=kms1 --query CiphertextBlob --output text
```

The entry is then `kms1:kms:` followed by that output.

Keep every key that sealed something. A key removed too soon leaves what it sealed unreadable.

## Turning it on

1. Set `ENCRYPTION_KEYS` to one new key and restart the API. New values are sealed with it; what `BETTER_AUTH_SECRET` sealed still opens.
2. Move the old values onto it, with the API image's command (or `pnpm --filter @otterflo/api cli keys reseal` in a checkout). It reads `DATABASE_URL`, `BETTER_AUTH_SECRET` and `ENCRYPTION_KEYS`:

   ```sh
   node dist/cli.js keys reseal
   ```

   It works in batches (`--batch-size`, default 500), leaves values already on the newest key alone, never overwrites a value that changed meanwhile, and says how many it moved per column. Stop it and run it again at any time.
3. Check: `node dist/cli.js keys status` counts the values by the key they are sealed with. `legacy` means sealed with `BETTER_AUTH_SECRET`.

## Rotating a key

1. Put the new key first: `ENCRYPTION_KEYS=k2:<new>,k1:<old>`. Restart the API (every instance).
2. Run `node dist/cli.js keys reseal`, then `keys status`, until nothing is left on `k1`.
3. Remove `k1` and restart.

Tokens signed with `k1` keep working until step 3, and run tokens live at most as long as their run. Storage tokens keep verifying: a reseal changes how a signing key is stored, not its kid.

If a key leaked, do all three steps at once, and see whether anything else that key opened needs replacing at its source (a model provider's key, a source's password).
