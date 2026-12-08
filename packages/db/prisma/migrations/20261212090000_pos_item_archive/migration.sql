-- A menu item (or category) deleted while past bills name it is removed from the menu, not marked sold out.
ALTER TABLE "PosItem" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "PosCategory" ADD COLUMN "archivedAt" TIMESTAMP(3);
