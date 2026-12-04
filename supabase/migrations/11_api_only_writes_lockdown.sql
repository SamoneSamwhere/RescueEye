-- Read-only browser access, now that every write goes through the API.
--
-- As of 2026-12-04 the web app makes no direct database writes: agency review,
-- staff activation, drones, incidents and profiles all go through the API
-- (api/routers/records.py, api/routers/auth.py PATCH /auth/me), which checks
-- role and agency and writes with the service-role key. Until then the public
-- anon key - readable by anyone from the website's code - still had full
-- read, write and TRUNCATE rights on every table, password hashes included,
-- because neither 07 nor 10 had been applied.
--
-- This leaves the browser (anon, and authenticated in case Supabase Auth
-- sign-ups are open) only the reads the web app still does, and never the
-- password hash or the push token. The API is unaffected: it uses the
-- service-role key. 07_security_rls.sql still applies cleanly afterwards: it
-- revokes everything from anon and grants authenticated what it needs itself.

BEGIN;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- What the web app still reads directly (every supabase.from() in src/).
GRANT SELECT ON agency, drone, incident TO anon, authenticated;

DO $$
DECLARE
  readable text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO readable
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'user'
    AND column_name NOT IN ('passwordHash', 'pushToken');
  EXECUTE format('GRANT SELECT (%s) ON "user" TO anon, authenticated', readable);
END $$;

-- Tables created later must not quietly hand the browser full rights again.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

COMMIT;
