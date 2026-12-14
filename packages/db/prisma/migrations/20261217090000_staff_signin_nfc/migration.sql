-- ADR-096: PIN sign-in for staff without a House account, phone approval, NFC tags, photo retention
ALTER TABLE "Checkpoint" ADD COLUMN "nfcSerial" TEXT;
ALTER TABLE "Checkpoint" ADD COLUMN "requireTap" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Checkpoint_nfcSerial_key" ON "Checkpoint"("nfcSerial");

CREATE TABLE "StaffPin" (
  "staffId" UUID NOT NULL,
  "digest" TEXT NOT NULL,
  "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "setByName" TEXT,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "lockedUntil" TIMESTAMP(3),
  "lastSignInAt" TIMESTAMP(3),
  CONSTRAINT "StaffPin_pkey" PRIMARY KEY ("staffId")
);
ALTER TABLE "StaffPin" ADD CONSTRAINT "StaffPin_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "StaffPhone" (
  "id" UUID NOT NULL,
  "staffId" UUID NOT NULL,
  "deviceHash" TEXT NOT NULL,
  "label" TEXT,
  "status" TEXT NOT NULL,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" UUID,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "StaffPhone_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffPhone_staffId_deviceHash_key" ON "StaffPhone"("staffId", "deviceHash");
CREATE INDEX "StaffPhone_status_idx" ON "StaffPhone"("status");
ALTER TABLE "StaffPhone" ADD CONSTRAINT "StaffPhone_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Setting" ("key", "value", "group", "updatedAt") VALUES ('rounds.photoDays', '30'::jsonb, 'GENERAL', now()) ON CONFLICT ("key") DO NOTHING;
