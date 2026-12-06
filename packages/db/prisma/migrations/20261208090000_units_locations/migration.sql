-- ADR-080: managed units and store locations that the item forms pick from.
CREATE TABLE "InventoryUnit" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryUnit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InventoryUnit_code_key" ON "InventoryUnit"("code");

CREATE TABLE "StoreLocation" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "notes" TEXT,
  "departmentCode" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StoreLocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StoreLocation_name_key" ON "StoreLocation"("name");

-- Common units first, then anything already used by an item or a pack.
INSERT INTO "InventoryUnit" ("code","name","sortOrder","isSeed") VALUES
 ('PIECE','Piece',1,true),('KG','Kilogram',2,true),('GRAM','Gram',3,true),('LITER','Litre',4,true),('ML','Millilitre',5,true),
 ('BOTTLE','Bottle',6,true),('CAN','Can',7,true),('PACK','Pack',8,true),('BOX','Box',9,true),('CARTON','Carton',10,true),
 ('CRATE','Crate',11,true),('BAG','Bag',12,true),('SACK','Sack',13,true),('JERRYCAN','Jerrycan',14,true),('ROLL','Roll',15,true),
 ('PAIR','Pair',16,true),('SET','Set',17,true),('DOZEN','Dozen',18,true),('TRAY','Tray',19,true),('UNIT','Unit',20,true)
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "InventoryUnit" ("code","name","sortOrder")
SELECT DISTINCT u, initcap(lower(u)), 100 FROM (
  SELECT upper(btrim("unit")) AS u FROM "InventoryItem"
  UNION SELECT upper(btrim("packUnit")) FROM "InventoryItem" WHERE "packUnit" IS NOT NULL
) x WHERE u <> '' ON CONFLICT ("code") DO NOTHING;

INSERT INTO "StoreLocation" ("name","sortOrder")
SELECT DISTINCT btrim("location"), 100 FROM "InventoryItem" WHERE "location" IS NOT NULL AND btrim("location") <> ''
ON CONFLICT ("name") DO NOTHING;
