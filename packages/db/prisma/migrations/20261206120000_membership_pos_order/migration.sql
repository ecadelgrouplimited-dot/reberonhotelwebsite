-- A membership sold at the POS remembers the bill it was paid on.
ALTER TABLE "HealthClubMembership" ADD COLUMN "posOrderId" UUID;
CREATE INDEX "HealthClubMembership_posOrderId_idx" ON "HealthClubMembership"("posOrderId");
