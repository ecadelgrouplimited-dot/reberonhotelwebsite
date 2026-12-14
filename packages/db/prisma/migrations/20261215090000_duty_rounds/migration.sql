-- ADR-095: Duty Rounds (M23)
CREATE TABLE "Checkpoint" (
  "id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'CHECKLIST',
  "zone" TEXT,
  "departmentCode" TEXT,
  "roomId" UUID,
  "items" JSONB NOT NULL DEFAULT '[]',
  "schedule" JSONB NOT NULL DEFAULT '{"mode":"ANY"}',
  "token" TEXT NOT NULL,
  "tokenIssuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "radiusM" INTEGER NOT NULL DEFAULT 40,
  "offRadius" TEXT NOT NULL DEFAULT 'FLAG',
  "needsConfirm" BOOLEAN NOT NULL DEFAULT true,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Checkpoint_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Checkpoint_code_key" ON "Checkpoint"("code");
CREATE UNIQUE INDEX "Checkpoint_token_key" ON "Checkpoint"("token");
CREATE INDEX "Checkpoint_isActive_idx" ON "Checkpoint"("isActive");

CREATE TABLE "ChecklistTemplate" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "items" JSONB NOT NULL DEFAULT '[]',
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ChecklistTemplate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RoundScan" (
  "id" UUID NOT NULL,
  "checkpointId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "userName" TEXT NOT NULL,
  "departmentCode" TEXT,
  "scannedAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueAt" TIMESTAMP(3),
  "timing" TEXT NOT NULL,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "accuracyM" INTEGER,
  "distanceM" INTEGER,
  "photoKey" TEXT,
  "answers" JSONB NOT NULL DEFAULT '[]',
  "note" TEXT,
  "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "issue" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "confirmedById" UUID,
  "confirmedByName" TEXT,
  "confirmedAt" TIMESTAMP(3),
  "confirmNote" TEXT,
  "confirmDistanceM" INTEGER,
  "confirmPhotoKey" TEXT,
  "workOrderId" UUID,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RoundScan_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RoundScan_checkpointId_scannedAt_idx" ON "RoundScan"("checkpointId", "scannedAt");
CREATE INDEX "RoundScan_userId_scannedAt_idx" ON "RoundScan"("userId", "scannedAt");
CREATE INDEX "RoundScan_status_idx" ON "RoundScan"("status");
CREATE INDEX "RoundScan_scannedAt_idx" ON "RoundScan"("scannedAt");
ALTER TABLE "RoundScan" ADD CONSTRAINT "RoundScan_checkpointId_fkey" FOREIGN KEY ("checkpointId") REFERENCES "Checkpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RoundMissNote" (
  "id" UUID NOT NULL,
  "checkpointId" UUID NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "byId" UUID NOT NULL,
  "byName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RoundMissNote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RoundMissNote_checkpointId_dueAt_key" ON "RoundMissNote"("checkpointId", "dueAt");
