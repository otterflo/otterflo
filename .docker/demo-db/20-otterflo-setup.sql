-- Otterflo: database roles and masked views for the source Larkspur demo.
-- Generated 2026-11-23T00:00:00.000Z, rules 7d0ba9c5849bf149. Run it again whenever the rules or audiences change.
-- Run it as the owner of the tables (the views read them with the owner's rights), for example:
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f setup.sql
-- Each audience's schema (otterflo_…) is dropped and made again: keep nothing else in it.
-- Set the login role's password yourself: ALTER ROLE "otterflo_reader" PASSWORD '…';

SET client_encoding = 'UTF8';
BEGIN;

-- The role the source signs in as. It reads nothing of its own: the runner switches to an audience's role.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'otterflo_reader') THEN CREATE ROLE "otterflo_reader" LOGIN NOINHERIT; END IF; END $$;
ALTER ROLE "otterflo_reader" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE "otterflo_reader" SET default_transaction_read_only = on;
REVOKE ALL ON ALL TABLES IN SCHEMA "public" FROM "otterflo_reader";

-- The default audience (visible columns only).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'otterflo_default') THEN CREATE ROLE "otterflo_default" NOLOGIN; END IF; END $$;
ALTER ROLE "otterflo_default" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT "otterflo_default" TO "otterflo_reader" WITH INHERIT FALSE, SET TRUE;
DROP SCHEMA IF EXISTS "otterflo_default" CASCADE;
CREATE SCHEMA "otterflo_default";
REVOKE ALL ON SCHEMA "otterflo_default" FROM PUBLIC;
GRANT USAGE ON SCHEMA "otterflo_default" TO "otterflo_default";
CREATE VIEW "otterflo_default"."accounts" WITH (security_barrier) AS SELECT "id", "name", "domain", "plan", "industry", "country", "seats", "created_at" FROM "public"."accounts";
GRANT SELECT ON "otterflo_default"."accounts" TO "otterflo_default";
CREATE VIEW "otterflo_default"."contacts" WITH (security_barrier) AS SELECT "id", "account_id", "title", "created_at" FROM "public"."contacts";
GRANT SELECT ON "otterflo_default"."contacts" TO "otterflo_default";
CREATE VIEW "otterflo_default"."invoices" WITH (security_barrier) AS SELECT "id", "account_id", "subscription_id", "number", "currency", "status", "issued_at", "paid_at" FROM "public"."invoices";
GRANT SELECT ON "otterflo_default"."invoices" TO "otterflo_default";
CREATE VIEW "otterflo_default"."product_events" WITH (security_barrier) AS SELECT "id", "account_id", "contact_id", "event", "occurred_at" FROM "public"."product_events";
GRANT SELECT ON "otterflo_default"."product_events" TO "otterflo_default";
CREATE VIEW "otterflo_default"."subscriptions" WITH (security_barrier) AS SELECT "id", "account_id", "plan", "status", "started_at", "canceled_at" FROM "public"."subscriptions";
GRANT SELECT ON "otterflo_default"."subscriptions" TO "otterflo_default";
CREATE VIEW "otterflo_default"."support_tickets" WITH (security_barrier) AS SELECT "id", "account_id", "contact_id", "subject", "priority", "status", "opened_at", "closed_at" FROM "public"."support_tickets";
GRANT SELECT ON "otterflo_default"."support_tickets" TO "otterflo_default";
COMMENT ON SCHEMA "otterflo_default" IS 'otterflo:7d0ba9c5849bf149';

-- The audience Support.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'otterflo_support') THEN CREATE ROLE "otterflo_support" NOLOGIN; END IF; END $$;
ALTER ROLE "otterflo_support" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT "otterflo_support" TO "otterflo_reader" WITH INHERIT FALSE, SET TRUE;
DROP SCHEMA IF EXISTS "otterflo_support" CASCADE;
CREATE SCHEMA "otterflo_support";
REVOKE ALL ON SCHEMA "otterflo_support" FROM PUBLIC;
GRANT USAGE ON SCHEMA "otterflo_support" TO "otterflo_support";
CREATE VIEW "otterflo_support"."accounts" WITH (security_barrier) AS SELECT "id", "name", "domain", "plan", "industry", "country", "seats", "created_at" FROM "public"."accounts";
GRANT SELECT ON "otterflo_support"."accounts" TO "otterflo_support";
CREATE VIEW "otterflo_support"."contacts" WITH (security_barrier) AS SELECT "id", "account_id", "first_name", "last_name", "email", CASE WHEN "phone" IS NULL THEN NULL WHEN length(regexp_replace("phone"::text, '[^0-9]', '', 'g')) >= 2 THEN '•••' || right(regexp_replace("phone"::text, '[^0-9]', '', 'g'), 2) ELSE '•••' END AS "phone", "title", "created_at" FROM "public"."contacts";
GRANT SELECT ON "otterflo_support"."contacts" TO "otterflo_support";
CREATE VIEW "otterflo_support"."invoices" WITH (security_barrier) AS SELECT "id", "account_id", "subscription_id", "number", "currency", "status", "issued_at", "paid_at", CASE WHEN "billing_email" IS NULL THEN NULL WHEN strpos("billing_email"::text, '@') > 1 THEN left("billing_email"::text, 1) || '•••' || substr("billing_email"::text, strpos("billing_email"::text, '@')) ELSE '•••' END AS "billing_email" FROM "public"."invoices";
GRANT SELECT ON "otterflo_support"."invoices" TO "otterflo_support";
CREATE VIEW "otterflo_support"."product_events" WITH (security_barrier) AS SELECT "id", "account_id", "contact_id", "event", "occurred_at", CASE WHEN "ip_address" IS NULL THEN NULL ELSE '•••' END AS "ip_address", "properties" FROM "public"."product_events";
GRANT SELECT ON "otterflo_support"."product_events" TO "otterflo_support";
CREATE VIEW "otterflo_support"."subscriptions" WITH (security_barrier) AS SELECT "id", "account_id", "plan", "status", "started_at", "canceled_at" FROM "public"."subscriptions";
GRANT SELECT ON "otterflo_support"."subscriptions" TO "otterflo_support";
CREATE VIEW "otterflo_support"."support_tickets" WITH (security_barrier) AS SELECT "id", "account_id", "contact_id", "subject", "priority", "status", "requester_email", "opened_at", "closed_at" FROM "public"."support_tickets";
GRANT SELECT ON "otterflo_support"."support_tickets" TO "otterflo_support";
COMMENT ON SCHEMA "otterflo_support" IS 'otterflo:7d0ba9c5849bf149';

-- The audience Finance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'otterflo_finance') THEN CREATE ROLE "otterflo_finance" NOLOGIN; END IF; END $$;
ALTER ROLE "otterflo_finance" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT "otterflo_finance" TO "otterflo_reader" WITH INHERIT FALSE, SET TRUE;
DROP SCHEMA IF EXISTS "otterflo_finance" CASCADE;
CREATE SCHEMA "otterflo_finance";
REVOKE ALL ON SCHEMA "otterflo_finance" FROM PUBLIC;
GRANT USAGE ON SCHEMA "otterflo_finance" TO "otterflo_finance";
CREATE VIEW "otterflo_finance"."accounts" WITH (security_barrier) AS SELECT "id", "name", "domain", "plan", "industry", "country", "seats", "tax_id", "created_at" FROM "public"."accounts";
GRANT SELECT ON "otterflo_finance"."accounts" TO "otterflo_finance";
CREATE VIEW "otterflo_finance"."contacts" WITH (security_barrier) AS SELECT "id", "account_id", CASE WHEN "first_name" IS NULL THEN NULL WHEN left("first_name"::text, 1) IN ('', '•') THEN '•••' ELSE left("first_name"::text, 1) || '•••' END AS "first_name", CASE WHEN "last_name" IS NULL THEN NULL WHEN left("last_name"::text, 1) IN ('', '•') THEN '•••' ELSE left("last_name"::text, 1) || '•••' END AS "last_name", CASE WHEN "email" IS NULL THEN NULL WHEN strpos("email"::text, '@') > 1 THEN left("email"::text, 1) || '•••' || substr("email"::text, strpos("email"::text, '@')) ELSE '•••' END AS "email", "title", "created_at" FROM "public"."contacts";
GRANT SELECT ON "otterflo_finance"."contacts" TO "otterflo_finance";
CREATE VIEW "otterflo_finance"."invoices" WITH (security_barrier) AS SELECT "id", "account_id", "subscription_id", "number", "amount_cents", "currency", "status", "issued_at", "paid_at", "billing_email", CASE WHEN "card_number" IS NULL THEN NULL WHEN length(regexp_replace("card_number"::text, '[^0-9]', '', 'g')) >= 4 THEN '•••• ' || right(regexp_replace("card_number"::text, '[^0-9]', '', 'g'), 4) ELSE '•••' END AS "card_number", CASE WHEN "billing_address" IS NULL THEN NULL ELSE '•••' END AS "billing_address" FROM "public"."invoices";
GRANT SELECT ON "otterflo_finance"."invoices" TO "otterflo_finance";
CREATE VIEW "otterflo_finance"."product_events" WITH (security_barrier) AS SELECT "id", "account_id", "contact_id", "event", "occurred_at" FROM "public"."product_events";
GRANT SELECT ON "otterflo_finance"."product_events" TO "otterflo_finance";
CREATE VIEW "otterflo_finance"."subscriptions" WITH (security_barrier) AS SELECT "id", "account_id", "plan", "status", "mrr_cents", "started_at", "canceled_at" FROM "public"."subscriptions";
GRANT SELECT ON "otterflo_finance"."subscriptions" TO "otterflo_finance";
CREATE VIEW "otterflo_finance"."support_tickets" WITH (security_barrier) AS SELECT "id", "account_id", "contact_id", "subject", "priority", "status", CASE WHEN "requester_email" IS NULL THEN NULL WHEN strpos("requester_email"::text, '@') > 1 THEN left("requester_email"::text, 1) || '•••' || substr("requester_email"::text, strpos("requester_email"::text, '@')) ELSE '•••' END AS "requester_email", "opened_at", "closed_at" FROM "public"."support_tickets";
GRANT SELECT ON "otterflo_finance"."support_tickets" TO "otterflo_finance";
COMMENT ON SCHEMA "otterflo_finance" IS 'otterflo:7d0ba9c5849bf149';

COMMIT;
