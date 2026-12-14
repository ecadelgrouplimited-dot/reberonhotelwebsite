-- ADR-095 stage 2: duties from House records, missed-round alerts
ALTER TABLE "Checkpoint" ADD COLUMN "autoSource" TEXT;
ALTER TABLE "Checkpoint" ADD COLUMN "autoDepartment" TEXT;
ALTER TABLE "Checkpoint" ADD COLUMN "lastMissAlertAt" TIMESTAMP(3);
ALTER TABLE "RoundScan" ADD COLUMN "sourceRef" TEXT;
CREATE UNIQUE INDEX "RoundScan_sourceRef_key" ON "RoundScan"("sourceRef");
