-- Sign-ins for the demo. Development only: the passwords are in the repository on purpose.
--
-- otterflo_reader: the demo source's role (demo-source.json), made by 20-otterflo-setup.sql. It
--   reads nothing itself; the runner switches to an audience's role and reads its masked views.
-- demo_readonly: a plain read-only role on the tables, for a source that uses the column check
--   alone (enforcement "checker").
-- demo_writer: a role that can change a table, so the connection test has a login to warn about.

ALTER ROLE otterflo_reader PASSWORD 'local-only-demo-reader';

CREATE ROLE demo_readonly LOGIN PASSWORD 'local-only-demo-readonly' NOINHERIT;
ALTER ROLE demo_readonly SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA public TO demo_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO demo_readonly;

CREATE ROLE demo_writer LOGIN PASSWORD 'local-only-demo-writer';
GRANT USAGE ON SCHEMA public TO demo_writer;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO demo_writer;
GRANT INSERT, UPDATE ON accounts TO demo_writer;
