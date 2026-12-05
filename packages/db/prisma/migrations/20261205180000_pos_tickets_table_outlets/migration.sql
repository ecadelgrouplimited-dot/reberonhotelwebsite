-- Kitchen tickets (KOTs) per round and station; tables served from an outlet
CREATE TABLE "PosTicket" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "outletId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "status" "PosOrderStatus" NOT NULL DEFAULT 'PENDING',
    "sentByName" TEXT,
    "startedById" UUID,
    "startedByName" TEXT,
    "startedAt" TIMESTAMP(3),
    "readyByName" TEXT,
    "readyAt" TIMESTAMP(3),
    "servedByName" TEXT,
    "servedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PosTicket_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PosTicket_orderId_seq_key" ON "PosTicket"("orderId", "seq");
CREATE INDEX "PosTicket_status_outletId_idx" ON "PosTicket"("status", "outletId");
ALTER TABLE "PosTicket" ADD CONSTRAINT "PosTicket_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PosOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PosTicket" ADD CONSTRAINT "PosTicket_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "PosOutlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PosOrderItem" ADD COLUMN "ticketId" UUID;
ALTER TABLE "PosOrderItem" ADD CONSTRAINT "PosOrderItem_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "PosTicket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PosTable" ADD COLUMN "outletId" UUID;
ALTER TABLE "PosTable" ADD CONSTRAINT "PosTable_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "PosOutlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing bills: one ticket per round and station, with the bill's status (served when it was paid/completed)
WITH groups AS (
  SELECT oi."orderId", oi.round, c."outletId", MIN(o."createdAt") AS at, MAX(o.status::text) AS status, MAX(oi."addedByName") AS who
  FROM "PosOrderItem" oi
  JOIN "PosOrder" o ON o.id = oi."orderId"
  JOIN "PosItem" i ON i.id = oi."itemId"
  JOIN "PosCategory" c ON c.id = i."categoryId"
  GROUP BY oi."orderId", oi.round, c."outletId"
), numbered AS (
  SELECT g.*, gen_random_uuid() AS id, ROW_NUMBER() OVER (PARTITION BY g."orderId" ORDER BY g.round, g."outletId") AS seq FROM groups g
), ins AS (
  INSERT INTO "PosTicket" (id, "orderId", "outletId", seq, round, status, "sentByName", "createdAt", "updatedAt", "servedAt")
  SELECT id, "orderId", "outletId", seq, round, status::"PosOrderStatus", who, at, at, CASE WHEN status = 'COMPLETED' THEN at END FROM numbered
  RETURNING id, "orderId", round, "outletId"
)
UPDATE "PosOrderItem" oi SET "ticketId" = ins.id
FROM ins, "PosItem" i, "PosCategory" c
WHERE ins."orderId" = oi."orderId" AND ins.round = oi.round AND i.id = oi."itemId" AND c.id = i."categoryId" AND c."outletId" = ins."outletId";
