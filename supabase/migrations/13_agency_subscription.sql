-- Agency subscriptions: one plan, paid outside the app, recorded by a System Admin.
--
-- agency."subscriptionEndsAt" is the date the agency is paid up to. Each
-- payment the System Admin records (POST /records/agencies/{id}/payments,
-- api/routers/records.py) is kept in subscription_payment and moves that date
-- on by whole months. What the agency can do as the date approaches and
-- passes - a 7-day warning, then a 7-day grace period, then no sign-in - is
-- worked out by the API (api/services/accounts/subscription.py), not stored.
--
-- Existing approved agencies get 30 days from today, the same as a newly
-- approved agency's trial, so nobody is locked out the moment this runs.
--
-- subscription_payment holds payment references and amounts: like the rest
-- since migration 11, the browser gets no access to it. The API reads and
-- writes it with the service-role key.
--
-- Run in the Supabase SQL editor BEFORE deploying the API that uses it. Safe to run twice.

BEGIN;

ALTER TABLE agency
  ADD COLUMN IF NOT EXISTS "subscriptionStartsAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "subscriptionEndsAt"   TIMESTAMPTZ;

UPDATE agency
SET "subscriptionStartsAt" = COALESCE("subscriptionStartsAt", now()),
    "subscriptionEndsAt"   = now() + INTERVAL '30 days'
WHERE "registrationStatus" = 'APPROVED'
  AND "subscriptionEndsAt" IS NULL;

CREATE TABLE IF NOT EXISTS subscription_payment (
  id              SERIAL PRIMARY KEY,
  "agencyId"      INTEGER NOT NULL REFERENCES agency(id) ON DELETE CASCADE,
  amount          NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  method          TEXT NOT NULL
                  CHECK (method IN ('BANK_TRANSFER', 'GCASH', 'CASH', 'CHECK', 'OTHER')),
  reference       TEXT,
  months          INTEGER NOT NULL CHECK (months BETWEEN 1 AND 36),
  "periodStart"   TIMESTAMPTZ NOT NULL,
  "periodEnd"     TIMESTAMPTZ NOT NULL CHECK ("periodEnd" > "periodStart"),
  notes           TEXT,
  "recordedBy"    INTEGER REFERENCES "user"(id) ON DELETE SET NULL,
  "recordedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS subscription_payment_agency_idx
  ON subscription_payment ("agencyId", "recordedAt" DESC);

ALTER TABLE subscription_payment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON subscription_payment FROM anon, authenticated;
REVOKE ALL ON SEQUENCE subscription_payment_id_seq FROM anon, authenticated;

COMMIT;
