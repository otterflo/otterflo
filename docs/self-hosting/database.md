# The database

The API and the storage service share one Postgres database: the API owns the `public` schema, the storage service `storage` (`docs/development.md`, "Database"). Run the API's migrations before a new API starts: `pnpm --filter @otterflo/api db:migrate`, or the migrate image.

## A password

`DATABASE_URL=postgres://otterflo:<password>@db.acme.example:5432/otterflo`, as in development. Add `?sslmode=verify-full&sslrootcert=/path/to/ca.pem` to check the server's certificate.

## IAM database auth (Amazon RDS and Aurora)

With `DATABASE_IAM_AUTH=true` the API signs a short-lived token with its AWS role for each new Postgres connection, in place of a password, so no database password exists anywhere. It covers every connection the API makes: Better Auth's pool, TypeORM's, the run events' reader, and the migrations CLI (`db:migrate`, the migrate image). The storage service signs its own the same way ("The storage service" below).

1. **Turn IAM authentication on** for the cluster or instance, and make a login that uses it:

   ```sql
   CREATE USER otterflo;
   GRANT rds_iam TO otterflo;
   GRANT ALL ON DATABASE otterflo TO otterflo;
   ```

2. **Let the API's role connect** as that user: `rds-db:connect` on `arn:aws:rds-db:<region>:<account>:dbuser:<cluster resource id>/otterflo`. On EC2 the instance role is enough: the default AWS credential chain finds it (IMDSv2 with a hop limit of 2 inside containers). No AWS keys go in the environment.

3. **Set the API's environment:**

   | Setting | Value |
   |---|---|
   | `DATABASE_IAM_AUTH` | `true` |
   | `DATABASE_URL` | `postgres://otterflo@<cluster endpoint>:5432/otterflo?sslmode=verify-full&sslrootcert=/etc/ssl/rds-global-bundle.pem`: the user, no password |
   | `DATABASE_IAM_REGION` | the cluster's region, such as `us-east-2`; unset, `AWS_REGION`, then `AWS_DEFAULT_REGION` |

   The token goes as the password, so the connection must check the server: `sslmode=verify-full` (the default with IAM auth) or `verify-ca`. Anything else, a password in the URL, or another URL parameter stops the API at start with a message that doesn't repeat the URL. Amazon's certificate bundle (the "global bundle" on the RDS documentation's SSL page) goes in a file named by `sslrootcert`, or in `NODE_EXTRA_CA_CERTS`.

**Tokens.** An RDS token works for 15 minutes. The API signs one when a connection needs it and reuses it for 10 minutes, so a new connection never gets one about to end; connections that ask at once share one signing. A connection already open keeps working past its token's end: RDS checks the token only as a connection opens. Signing happens on the instance, with no call to AWS beyond the role's credentials, which the credential chain refreshes before they expire.

**Limits.** RDS takes up to 200 new IAM connections a second per instance. The API's pools hold their connections, so only a restart or a burst of new pooled connections signs many at once.

## The storage service

The storage service (sqlx) takes the same three settings, `DATABASE_IAM_AUTH`, `DATABASE_URL` and `DATABASE_IAM_REGION` (then `AWS_REGION`, then `AWS_DEFAULT_REGION`), with the same rules: the user and no password in the URL, `sslmode=verify-full` (the default) or `verify-ca` with Amazon's bundle in `sslrootcert`, no other URL parameter, and errors that never repeat the URL. Every connection it makes goes through them: its pool, the change feed's listener, its migrations at start, and the commands that read the database (`migrate`, `rekey`).

- **Its login** is its own, with `rds_iam` too, and its role needs `rds-db:connect` on that user, as the API's does:

  ```sql
  CREATE USER otterflo_storage;
  GRANT rds_iam TO otterflo_storage;
  GRANT CREATE ON DATABASE otterflo TO otterflo_storage;
  ```

- **Credentials** come from the default AWS chain: `AWS_ACCESS_KEY_ID` and its secret, a web identity, a container's credentials endpoint, then the instance's role through IMDSv2 (a hop limit of 2 inside containers). On EC2 the instance role is all it needs.
- **Tokens.** It signs one as its pool opens and gives the pool a fresh one every 10 minutes, for the connections it opens next; a token works for 15. If signing fails (the credentials can't be had), it tries again 30 seconds later, and the last token holds until then. Signing is SigV4 on the instance, with no call to AWS beyond the credentials.
