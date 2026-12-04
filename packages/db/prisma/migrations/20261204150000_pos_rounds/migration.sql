-- Rounds on an open POS bill: who added each line and where (any till can add to any open bill)
ALTER TABLE "PosOrderItem" ADD COLUMN "round" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "addedByName" TEXT,
ADD COLUMN "addedAtOutlet" TEXT;
