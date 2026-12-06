-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "StockInsightKind" AS ENUM ('VARIANCE', 'PRICE_JUMP', 'LOW_STOCK', 'DEAD_STOCK', 'NO_RECIPE', 'MARGIN_DROP', 'OVER_ORDER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequisitionStatus" ADD VALUE 'PURCHASED';
ALTER TYPE "RequisitionStatus" ADD VALUE 'RECEIVED';

-- AlterTable
ALTER TABLE "InventoryItem" ADD COLUMN     "avgCostMinor" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "currency" "Currency" NOT NULL DEFAULT 'UGX',
ADD COLUMN     "lastPurchaseMinor" BIGINT,
ADD COLUMN     "lastPurchasedAt" TIMESTAMP(3),
ADD COLUMN     "packSize" INTEGER,
ADD COLUMN     "packUnit" TEXT,
ADD COLUMN     "supplierId" UUID;

-- AlterTable
ALTER TABLE "Requisition" ADD COLUMN     "expenseId" UUID,
ADD COLUMN     "purchasedAt" TIMESTAMP(3),
ADD COLUMN     "purchasedBy" TEXT,
ADD COLUMN     "purchasedById" UUID,
ADD COLUMN     "receiptMediaId" UUID,
ADD COLUMN     "receivedAt" TIMESTAMP(3),
ADD COLUMN     "receivedBy" TEXT,
ADD COLUMN     "receivedById" UUID,
ADD COLUMN     "supplierId" UUID,
ADD COLUMN     "totalActualMinor" BIGINT;

-- AlterTable
ALTER TABLE "RequisitionItem" ADD COLUMN     "actualTotalMinor" BIGINT,
ADD COLUMN     "actualUnitMinor" BIGINT,
ADD COLUMN     "quantityReceived" INTEGER,
ADD COLUMN     "receivedAt" TIMESTAMP(3),
ADD COLUMN     "supplierId" UUID;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "costMinor" BIGINT,
ADD COLUMN     "countSessionId" UUID,
ADD COLUMN     "currency" "Currency" NOT NULL DEFAULT 'UGX',
ADD COLUMN     "expectedQty" INTEGER,
ADD COLUMN     "expenseId" UUID,
ADD COLUMN     "posOrderId" UUID,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "requisitionId" UUID,
ADD COLUMN     "supplierId" UUID;

-- CreateTable
CREATE TABLE "RecipeLine" (
    "id" UUID NOT NULL,
    "posItemId" UUID NOT NULL,
    "inventoryItemId" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "note" TEXT,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecipeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockCountSession" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "department" "Department",
    "status" "StockCountStatus" NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "startedById" UUID,
    "startedByName" TEXT NOT NULL,
    "closedById" UUID,
    "closedByName" TEXT,
    "closedAt" TIMESTAMP(3),
    "itemsCounted" INTEGER NOT NULL DEFAULT 0,
    "gapValueMinor" BIGINT NOT NULL DEFAULT 0,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockCountSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockInsight" (
    "id" UUID NOT NULL,
    "kind" "StockInsightKind" NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "itemId" UUID,
    "posItemId" UUID,
    "periodFrom" DATE NOT NULL,
    "periodTo" DATE NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'WARN',
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "valueMinor" BIGINT,
    "currency" "Currency" NOT NULL DEFAULT 'UGX',
    "acknowledgedById" UUID,
    "acknowledgedBy" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockInsight_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecipeLine_inventoryItemId_idx" ON "RecipeLine"("inventoryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipeLine_posItemId_inventoryItemId_key" ON "RecipeLine"("posItemId", "inventoryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "StockCountSession_number_key" ON "StockCountSession"("number");

-- CreateIndex
CREATE INDEX "StockCountSession_status_createdAt_idx" ON "StockCountSession"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StockInsight_acknowledgedAt_createdAt_idx" ON "StockInsight"("acknowledgedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockInsight_kind_subjectKey_periodFrom_periodTo_key" ON "StockInsight"("kind", "subjectKey", "periodFrom", "periodTo");

-- CreateIndex
CREATE INDEX "StockMovement_createdAt_idx" ON "StockMovement"("createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_requisitionId_idx" ON "StockMovement"("requisitionId");

-- CreateIndex
CREATE INDEX "StockMovement_countSessionId_idx" ON "StockMovement"("countSessionId");

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_posItemId_fkey" FOREIGN KEY ("posItemId") REFERENCES "PosItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill (ADR-076)
-- The average cost starts from the cost each item already carries.
UPDATE "InventoryItem" SET "avgCostMinor" = "unitCostMinor" WHERE "avgCostMinor" = 0 AND "unitCostMinor" > 0;
-- A menu item already linked 1:1 to a stock item (a bottle) becomes a one-unit recipe.
INSERT INTO "RecipeLine" ("id", "posItemId", "inventoryItemId", "quantity", "isSeed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), p."id", p."inventoryItemId", 1, p."isSeed", now(), now()
FROM "PosItem" p
JOIN "InventoryItem" i ON i."id" = p."inventoryItemId"
ON CONFLICT ("posItemId", "inventoryItemId") DO NOTHING;

-- AddForeignKey
ALTER TABLE "Requisition" ADD CONSTRAINT "Requisition_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
