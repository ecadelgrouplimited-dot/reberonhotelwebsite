-- ADR-093: room charges count in the balance; one member number for life; dollar rate for room charges.

ALTER TABLE "Reservation" ADD COLUMN "roomChargesAllowed" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "HealthClubAccessLog" ADD COLUMN "folioLineId" UUID;

CREATE TABLE "HealthClubTerm" (
  "id" UUID NOT NULL,
  "membershipId" UUID NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'JOIN',
  "packageId" UUID,
  "packageName" TEXT,
  "service" "HealthClubService" NOT NULL,
  "tier" "MembershipTier" NOT NULL,
  "startDate" TIMESTAMP(3) NOT NULL,
  "endDate" TIMESTAMP(3) NOT NULL,
  "currency" "Currency" NOT NULL DEFAULT 'UGX',
  "amountMinor" BIGINT NOT NULL,
  "paymentMethod" TEXT,
  "documentId" UUID,
  "posOrderId" UUID,
  "createdById" UUID,
  "createdByName" TEXT,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HealthClubTerm_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HealthClubTerm_membershipId_startDate_idx" ON "HealthClubTerm"("membershipId", "startDate");
CREATE INDEX "HealthClubTerm_createdAt_idx" ON "HealthClubTerm"("createdAt");
ALTER TABLE "HealthClubTerm" ADD CONSTRAINT "HealthClubTerm_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "HealthClubMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every existing membership becomes its own first term (same money, same day, same receipt).
INSERT INTO "HealthClubTerm" ("id", "membershipId", "kind", "packageId", "packageName", "service", "tier", "startDate", "endDate", "currency", "amountMinor", "documentId", "posOrderId", "isSeed", "createdAt")
SELECT gen_random_uuid(), m."id", 'JOIN', m."packageId", m."packageName", m."service", m."tier", m."startDate", m."endDate", m."currency", m."amountMinor", m."documentId", m."posOrderId", m."isSeed", m."createdAt"
FROM "HealthClubMembership" m;

-- The dollar rate used when a bill in one currency is charged to a room bill in the other ('' = not set: refused).
INSERT INTO "Setting" ("key", "value", "group", "updatedAt")
VALUES ('finance.usdRate', '""'::jsonb, 'GENERAL', now())
ON CONFLICT ("key") DO NOTHING;

-- Repair 1: POS bills charged to a room added a folio line but never raised the stay's total, so the
-- balance (and check-out) left them out. Same-currency ones are added to the total now, with a history note.
WITH pos AS (
  SELECT f."reservationId" AS rid, SUM(fl."amountMinor") AS s, COUNT(*) AS n
  FROM "PosOrder" o
  JOIN "FolioLine" fl ON fl."id" = o."folioLineId"
  JOIN "Folio" f ON f."id" = fl."folioId"
  WHERE o."currency"::text = f."currency"::text
  GROUP BY f."reservationId"
), fixed AS (
  UPDATE "Reservation" r SET "totalMinor" = r."totalMinor" + pos.s, "version" = r."version" + 1
  FROM pos
  WHERE r."id" = pos.rid AND r."status" IN ('CONFIRMED', 'IN_HOUSE', 'CHECKED_OUT') AND pos.s <> 0
  RETURNING r."id", r."currency", pos.s, pos.n
)
INSERT INTO "ReservationChange" ("id", "reservationId", "kind", "summary", "createdAt")
SELECT gen_random_uuid(), fixed."id", 'charge',
  'Correction: ' || fixed.n || ' POS bill(s) charged to the room (' || fixed."currency" || ' ' || fixed.s || ') now count in the balance', now()
FROM fixed;

-- Repair 2: a POS bill in the other currency was posted as the same number (UGX 30,000 became USD 30,000.00).
-- Reverse that line; a bill paid wholly to the room opens again on the stay, to be charged properly or paid.
CREATE TEMP TABLE wrong_cur AS
SELECT o."id" AS oid, o."orderNumber", o."currency" AS ocur, o."documentId", fl."id" AS lid, fl."folioId", fl."amountMinor", f."reservationId" AS rid, f."currency" AS fcur
FROM "PosOrder" o
JOIN "FolioLine" fl ON fl."id" = o."folioLineId"
JOIN "Folio" f ON f."id" = fl."folioId"
WHERE o."currency"::text <> f."currency"::text;

INSERT INTO "FolioLine" ("id", "folioId", "kind", "description", "date", "quantity", "amountMinor", "reversesLineId", "createdAt")
SELECT gen_random_uuid(), w."folioId", 'ADJUSTMENT',
  'Correction: POS bill ' || w."orderNumber" || ' was in ' || w.ocur || ' and was posted here without conversion — reversed',
  CURRENT_DATE, 1, -w."amountMinor", w.lid, now()
FROM wrong_cur w;

INSERT INTO "ReservationChange" ("id", "reservationId", "kind", "summary", "createdAt")
SELECT gen_random_uuid(), w.rid, 'credit',
  'Correction: POS bill ' || w."orderNumber" || ' (' || w.ocur || ' ' || w."amountMinor" || ') had been posted to this ' || w.fcur || ' bill without conversion; reversed' ||
  CASE WHEN w."documentId" IS NULL THEN ' and the bill reopened — charge it again or take payment' ELSE '' END, now()
FROM wrong_cur w;

UPDATE "PosOrder" o SET "folioLineId" = NULL, "settledAt" = NULL, "paymentMethod" = 'CASH', "updatedAt" = now()
FROM wrong_cur w WHERE o."id" = w.oid AND w."documentId" IS NULL;

DROP TABLE wrong_cur;
