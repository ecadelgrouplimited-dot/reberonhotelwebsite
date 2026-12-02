-- Product barcodes for scan-and-sell (POS) and scan-to-receive / scan-to-count (inventory). ADR-057.
CREATE TABLE "ProductBarcode" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "inventoryItemId" UUID,
    "posItemId" UUID,
    "packQuantity" INTEGER NOT NULL DEFAULT 1,
    "label" TEXT,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductBarcode_pkey" PRIMARY KEY ("id"),
    -- exactly one owner: a stock item or a menu item
    CONSTRAINT "ProductBarcode_one_owner" CHECK (("inventoryItemId" IS NULL) <> ("posItemId" IS NULL)),
    CONSTRAINT "ProductBarcode_pack_positive" CHECK ("packQuantity" BETWEEN 1 AND 10000)
);

CREATE UNIQUE INDEX "ProductBarcode_code_key" ON "ProductBarcode"("code");
CREATE INDEX "ProductBarcode_inventoryItemId_idx" ON "ProductBarcode"("inventoryItemId");
CREATE INDEX "ProductBarcode_posItemId_idx" ON "ProductBarcode"("posItemId");

ALTER TABLE "ProductBarcode" ADD CONSTRAINT "ProductBarcode_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBarcode" ADD CONSTRAINT "ProductBarcode_posItemId_fkey" FOREIGN KEY ("posItemId") REFERENCES "PosItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
