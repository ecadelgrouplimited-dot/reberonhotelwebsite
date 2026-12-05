-- Split POS payments: one bill paid partly in cash, partly by Mobile Money, card, bank or room
CREATE TABLE "PosPayment" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "method" "PosPaymentMethod" NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PosPayment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PosPayment_orderId_idx" ON "PosPayment"("orderId");
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PosOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
