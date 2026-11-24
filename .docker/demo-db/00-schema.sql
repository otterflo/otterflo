-- Larkspur Analytics: an invented B2B SaaS company, for trying data sources
-- (contracts/data-sources.md, docs/development.md "Demo database"). Every name, address, email
-- and number here is made up. Runs once, when the demo-db container starts on an empty disk.

CREATE TABLE accounts (
  id integer PRIMARY KEY,
  name text NOT NULL,
  domain text NOT NULL,
  plan text NOT NULL CHECK (plan IN ('starter', 'growth', 'enterprise')),
  industry text NOT NULL,
  country text NOT NULL,
  seats integer NOT NULL,
  tax_id text,
  created_at timestamptz NOT NULL
);

CREATE TABLE contacts (
  id integer PRIMARY KEY,
  account_id integer NOT NULL REFERENCES accounts (id),
  first_name text NOT NULL,
  last_name text NOT NULL,
  email text NOT NULL,
  phone text,
  title text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE subscriptions (
  id integer PRIMARY KEY,
  account_id integer NOT NULL REFERENCES accounts (id),
  plan text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'canceled')),
  mrr_cents integer NOT NULL,
  started_at date NOT NULL,
  canceled_at date
);

CREATE TABLE invoices (
  id integer PRIMARY KEY,
  account_id integer NOT NULL REFERENCES accounts (id),
  subscription_id integer NOT NULL REFERENCES subscriptions (id),
  number text NOT NULL UNIQUE,
  amount_cents integer NOT NULL,
  currency text NOT NULL,
  status text NOT NULL CHECK (status IN ('paid', 'open', 'overdue', 'void')),
  issued_at date NOT NULL,
  paid_at date,
  billing_email text NOT NULL,
  card_number text,
  billing_address text
);

CREATE TABLE support_tickets (
  id integer PRIMARY KEY,
  account_id integer NOT NULL REFERENCES accounts (id),
  contact_id integer NOT NULL REFERENCES contacts (id),
  subject text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status text NOT NULL CHECK (status IN ('open', 'pending', 'solved')),
  requester_email text NOT NULL,
  opened_at timestamptz NOT NULL,
  closed_at timestamptz
);

CREATE TABLE product_events (
  id bigint PRIMARY KEY,
  account_id integer NOT NULL REFERENCES accounts (id),
  contact_id integer REFERENCES contacts (id),
  event text NOT NULL,
  occurred_at timestamptz NOT NULL,
  ip_address inet,
  properties jsonb NOT NULL DEFAULT '{}'
);
