-- Deterministic rows for Larkspur Analytics: the same every time, from arithmetic on the row
-- number. Names, companies, streets and cities are invented; emails use .example domains,
-- phones the fictional 555-01xx range, IP addresses the documentation ranges, and card numbers
-- a test pattern.

INSERT INTO accounts (id, name, domain, plan, industry, country, seats, tax_id, created_at)
SELECT i,
       n.name,
       lower(regexp_replace(n.name, '[^A-Za-z]', '', 'g')) || '.example',
       (ARRAY['starter', 'growth', 'enterprise'])[1 + i % 3],
       (ARRAY['Retail', 'Healthcare', 'Logistics', 'Education', 'Fintech', 'Media'])[1 + i % 6],
       (ARRAY['US', 'GB', 'DE', 'CA', 'AU', 'NL', 'FR'])[1 + i % 7],
       5 + (i * 37) % 200,
       'TX-' || lpad(((i * 7919) % 1000000)::text, 6, '0'),
       timestamptz '2024-01-15 09:00:00+00' + (i * 11) * interval '1 day'
FROM generate_series(1, 30) AS i,
     LATERAL (SELECT (ARRAY['Quillfeather', 'Marrowby', 'Tidewell', 'Brackenridge', 'Cindervale', 'Fernhollow',
                            'Glimmerstone', 'Hazelmoor', 'Ironbark', 'Juniper Row', 'Kestrel Bay', 'Lanternfield',
                            'Mossgrove', 'Nettlecombe', 'Orchard Lane', 'Pebblebrook', 'Quartzhill', 'Rowanbrook',
                            'Saltmarsh', 'Thistledown'])[1 + (i - 1) % 20]
                     || ' ' || (ARRAY['Labs', 'Works', 'Studio', 'Systems', 'Supply', 'Health', 'Logistics'])[1 + (i * 3) % 7]
                     AS name) AS n;

-- Four contacts per account: contact c belongs to account 1 + (c - 1) % 30.
INSERT INTO contacts (id, account_id, first_name, last_name, email, phone, title, created_at)
SELECT i,
       a.id,
       n.first_name,
       n.last_name,
       lower(n.first_name) || '.' || lower(n.last_name) || '@' || a.domain,
       CASE WHEN i % 9 = 0 THEN NULL ELSE '+1 555 01' || lpad((i % 100)::text, 2, '0') END,
       (ARRAY['Head of Operations', 'Data Analyst', 'Finance Director', 'IT Manager', 'Support Lead', 'Product Manager'])[1 + i % 6],
       a.created_at + (i % 40) * interval '1 day'
FROM generate_series(1, 120) AS i
JOIN accounts a ON a.id = 1 + (i - 1) % 30,
     LATERAL (SELECT (ARRAY['Ada', 'Bruno', 'Celia', 'Dmitri', 'Esme', 'Farid', 'Greta', 'Hugo', 'Ines', 'Jonah', 'Kaia', 'Luca',
                            'Mira', 'Nico', 'Oona', 'Pavel', 'Quinn', 'Rosa', 'Soren', 'Tamsin', 'Ulla', 'Viggo', 'Wren', 'Yara'])[1 + (i - 1) % 24]
                     AS first_name,
                     (ARRAY['Abernathy', 'Blackwood', 'Castellane', 'Dunmore', 'Everly', 'Fairbairn', 'Greystone', 'Holloway',
                            'Ivers', 'Jessop', 'Kilbride', 'Lowell', 'Merriweather', 'Northcott', 'Oakhurst', 'Pemberly',
                            'Quarles', 'Ravensworth', 'Stroud', 'Thornbury'])[1 + (i * 7) % 20]
                     AS last_name) AS n;

-- One subscription per account, on its plan.
INSERT INTO subscriptions (id, account_id, plan, status, mrr_cents, started_at, canceled_at)
SELECT a.id,
       a.id,
       a.plan,
       CASE a.id % 10 WHEN 0 THEN 'canceled' WHEN 7 THEN 'past_due' WHEN 4 THEN 'trialing' ELSE 'active' END,
       a.seats * CASE a.plan WHEN 'starter' THEN 1200 WHEN 'growth' THEN 2500 ELSE 4800 END,
       (a.created_at + interval '3 days')::date,
       CASE WHEN a.id % 10 = 0 THEN date '2026-09-30' END
FROM accounts a;

-- Six monthly invoices per subscription, May to October 2026.
INSERT INTO invoices (id, account_id, subscription_id, number, amount_cents, currency, status, issued_at, paid_at,
                      billing_email, card_number, billing_address)
SELECT i,
       s.account_id,
       s.id,
       'INV-2026-' || lpad(i::text, 4, '0'),
       s.mrr_cents,
       CASE a.country WHEN 'GB' THEN 'GBP' WHEN 'DE' THEN 'EUR' WHEN 'NL' THEN 'EUR' WHEN 'FR' THEN 'EUR' ELSE 'USD' END,
       x.status,
       x.issued_at,
       CASE WHEN x.status = 'paid' THEN x.issued_at + (i % 9) END,
       'billing@' || a.domain,
       '4000 0000 0000 ' || lpad(((i * 37) % 10000)::text, 4, '0'),
       (100 + (i * 13) % 900)::text || ' '
         || (ARRAY['Larch Street', 'Willow Way', 'Harbor Road', 'Copper Lane', 'Mill Row', 'Aster Court'])[1 + i % 6] || ', '
         || (ARRAY['Northfield', 'Easton Vale', 'Port Amberly', 'Linden Cross', 'Westmere'])[1 + i % 5]
FROM generate_series(1, 180) AS i
JOIN subscriptions s ON s.id = 1 + (i - 1) % 30
JOIN accounts a ON a.id = s.account_id,
     LATERAL (SELECT (date '2026-05-01' + ((i - 1) / 30) * interval '1 month')::date AS issued_at,
                     CASE WHEN (i - 1) / 30 = 5 AND i % 4 = 0 THEN 'open'
                          WHEN i % 17 = 0 THEN 'overdue'
                          WHEN i % 29 = 0 THEN 'void'
                          ELSE 'paid' END AS status) AS x;

INSERT INTO support_tickets (id, account_id, contact_id, subject, priority, status, requester_email, opened_at, closed_at)
SELECT i,
       c.account_id,
       c.id,
       (ARRAY['Export to CSV times out', 'Invite link expired', 'Dashboard shows no data', 'Invoice address is wrong',
              'SSO sign-in loops', 'API rate limit questions', 'Seat count after upgrade', 'Alert emails arrive late'])[1 + i % 8],
       (ARRAY['low', 'normal', 'normal', 'high', 'urgent'])[1 + i % 5],
       (ARRAY['open', 'pending', 'solved', 'solved'])[1 + i % 4],
       c.email,
       timestamptz '2026-08-01 08:00:00+00' + (i * 17) * interval '1 hour',
       CASE WHEN 1 + i % 4 >= 3 THEN timestamptz '2026-08-01 08:00:00+00' + (i * 17 + 20 + i % 30) * interval '1 hour' END
FROM generate_series(1, 90) AS i
JOIN contacts c ON c.id = 1 + (i * 5 - 1) % 120;

-- Account a's contacts are a, a + 30, a + 60 and a + 90.
INSERT INTO product_events (id, account_id, contact_id, event, occurred_at, ip_address, properties)
SELECT i,
       1 + (i - 1) % 30,
       1 + (i - 1) % 30 + 30 * (i % 4),
       (ARRAY['login', 'dashboard.viewed', 'report.exported', 'seat.added', 'api_key.created', 'alert.created'])[1 + i % 6],
       timestamptz '2026-10-01 00:00:00+00' + (i * 97) * interval '1 minute',
       CASE WHEN i % 2 = 0 THEN ('198.51.100.' || (1 + i % 250))::inet ELSE ('203.0.113.' || (1 + i % 250))::inet END,
       jsonb_build_object('browser', (ARRAY['Firefox', 'Chrome', 'Safari', 'Edge'])[1 + i % 4], 'version', 1 + i % 3)
FROM generate_series(1, 300) AS i;

ANALYZE;
