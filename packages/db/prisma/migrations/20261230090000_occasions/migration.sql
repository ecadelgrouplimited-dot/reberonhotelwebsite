-- Reservations for New Year and other special days (ADR-113).
-- CreateTable
CREATE TABLE "Occasion" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isOpen" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Occasion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OccasionReservation" (
    "id" UUID NOT NULL,
    "occasionId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "requestId" TEXT,
    "dayId" TEXT NOT NULL,
    "partySize" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "note" TEXT,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "totalMinor" BIGINT NOT NULL DEFAULT 0,
    "depositMinor" BIGINT NOT NULL DEFAULT 0,
    "currency" "Currency" NOT NULL DEFAULT 'UGX',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "arrivedGuests" INTEGER,
    "arrivedAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'web',
    "createdByName" TEXT,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OccasionReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OccasionPayment" (
    "id" UUID NOT NULL,
    "reservationId" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'UGX',
    "reference" TEXT,
    "payerPhone" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "recordedById" UUID,
    "recordedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OccasionPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Occasion_slug_key" ON "Occasion"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "OccasionReservation_number_key" ON "OccasionReservation"("number");

-- CreateIndex
CREATE UNIQUE INDEX "OccasionReservation_requestId_key" ON "OccasionReservation"("requestId");

-- CreateIndex
CREATE INDEX "OccasionReservation_occasionId_status_idx" ON "OccasionReservation"("occasionId", "status");

-- CreateIndex
CREATE INDEX "OccasionReservation_occasionId_phone_idx" ON "OccasionReservation"("occasionId", "phone");

-- CreateIndex
CREATE INDEX "OccasionPayment_reservationId_idx" ON "OccasionPayment"("reservationId");

-- CreateIndex
CREATE INDEX "OccasionPayment_status_idx" ON "OccasionPayment"("status");

-- AddForeignKey
ALTER TABLE "OccasionReservation" ADD CONSTRAINT "OccasionReservation_occasionId_fkey" FOREIGN KEY ("occasionId") REFERENCES "Occasion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OccasionPayment" ADD CONSTRAINT "OccasionPayment_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "OccasionReservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One mobile money transaction is counted once, whichever reservation it is typed on.
CREATE UNIQUE INDEX "OccasionPayment_momo_reference_key" ON "OccasionPayment"("reference") WHERE "status" = 'CONFIRMED' AND "method" = 'MOBILE_MONEY' AND "reference" IS NOT NULL;

-- New Year 2027, closed until the hotel adds its mobile money number and opens it. No prices or times are
-- invented: guests pick from the real menu, and packages are added in the House.
INSERT INTO "Occasion" ("id", "slug", "name", "isOpen", "config", "updatedAt") VALUES (
  gen_random_uuid(), 'new-year', 'New Year at Reberon', false,
  '{
    "theme": "newyear",
    "greeting": "Welcome 2027 with us",
    "subline": "Reserve your place and choose what you would like",
    "message": "Tell us how many of you are coming and pick your food and drinks, so everything is ready when you arrive.",
    "coverId": null,
    "prefix": "NY",
    "days": [
      {"id": "eve", "label": "New Year''s Eve", "date": "2026-12-31", "time": null, "note": null, "capacity": null, "walkIns": 0, "isOpen": true},
      {"id": "day", "label": "New Year''s Day", "date": "2027-01-01", "time": null, "note": null, "capacity": null, "walkIns": 0, "isOpen": true}
    ],
    "options": [],
    "useMenu": true,
    "maxParty": 20,
    "closesAt": null,
    "editUntil": null,
    "deposit": {"kind": "NONE", "value": 0},
    "payTo": [],
    "payNote": null,
    "phone": null,
    "whatsapp": null,
    "terms": null
  }'::jsonb,
  CURRENT_TIMESTAMP
);
