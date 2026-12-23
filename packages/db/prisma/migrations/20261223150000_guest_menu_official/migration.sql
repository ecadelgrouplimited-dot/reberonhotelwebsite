-- The official menu booklet of 2026-12-23 (ADR-106): what it adds or changes against the first menu.
-- Text is only changed where it still reads as first loaded, so edits made in the House are kept.

-- Added: Pan-Fried Beef Cutlets, under Main Course after Pan-Fried Goat.
INSERT INTO "GuestMenuItem" ("id","sectionId","name","size","description","prices","currency","tags","sortOrder","isAvailable","isHidden","isSeed","updatedAt")
SELECT 'fb880448-7324-5f75-9263-57cb42a433d7','5048ab83-291a-5c1c-949c-45a38fa31dbe','Pan-Fried Beef Cutlets',NULL,'Beef pan-fried with vegetables, served with fries or wedges.','["30000"]'::jsonb,'UGX',ARRAY[]::TEXT[],45,true,false,false,CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "GuestMenuSection" WHERE "id" = '5048ab83-291a-5c1c-949c-45a38fa31dbe')
  AND NOT EXISTS (SELECT 1 FROM "GuestMenuItem" WHERE "sectionId" = '5048ab83-291a-5c1c-949c-45a38fa31dbe' AND lower("name") LIKE '%beef cutlet%');

-- The Full English Breakfast no longer comes with bacon.
UPDATE "GuestMenuItem" SET "description" = 'Eggs prepared to your choice, sausages, baked beans, avocado and toasted bread.', "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = '187b6440-14d2-5f8b-a9b7-541bb2079187' AND "description" = 'Eggs prepared to your choice, bacon, sausages, baked beans, avocado and toasted bread.';

-- The house name for whiskey and soda.
UPDATE "GuestMenuItem" SET "name" = 'Whiskey Island', "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'bd163c83-b83b-5b7e-8f69-f1ba02b1aa13' AND "name" = 'Whiskey Highball';

-- Food sections in the booklet's order.
UPDATE "GuestMenuSection" SET "sortOrder" = 10, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'b4d2cf49-f702-5e3f-88bc-0635f2db129a'; -- Breakfast
UPDATE "GuestMenuSection" SET "sortOrder" = 20, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '6491d1c6-f6f5-59db-82a2-9d0528a0f938'; -- Starters
UPDATE "GuestMenuSection" SET "sortOrder" = 30, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'c3d3d446-6b81-52fd-8ff4-08147bd0286b'; -- Cold Appetizers
UPDATE "GuestMenuSection" SET "sortOrder" = 40, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'a945dfe4-33de-5e0e-95bb-eaf2a9c998d7'; -- Hot Appetizers
UPDATE "GuestMenuSection" SET "sortOrder" = 50, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '5048ab83-291a-5c1c-949c-45a38fa31dbe'; -- Main Course
UPDATE "GuestMenuSection" SET "sortOrder" = 60, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'c22b489c-e748-50db-ab89-9a0e35e95c9f'; -- Indian Delights
UPDATE "GuestMenuSection" SET "sortOrder" = 70, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '77fab71d-44dc-5275-a03f-c492836fb40f'; -- Sandwiches
UPDATE "GuestMenuSection" SET "sortOrder" = 80, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'e0860b9e-9695-56b4-af87-2d92d9fbc59a'; -- Burgers
UPDATE "GuestMenuSection" SET "sortOrder" = 90, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'fe064a18-d2f0-5e96-813f-158e0b3f8d00'; -- Pizzas
UPDATE "GuestMenuSection" SET "sortOrder" = 100, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'e27f82cd-24dc-5656-b34a-1f9c9ab13fad'; -- Pastas
UPDATE "GuestMenuSection" SET "sortOrder" = 110, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '7c3a116b-56c3-5694-a6ec-54a57cfe06b4'; -- Glazed Platters
UPDATE "GuestMenuSection" SET "sortOrder" = 120, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '35dcf3fc-1874-5f1d-8c1d-93c71950b82d'; -- Sides & Extras
UPDATE "GuestMenuSection" SET "sortOrder" = 130, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '87b94cb9-19cf-5538-bdce-62fad47a5038'; -- Desserts
UPDATE "GuestMenuSection" SET "sortOrder" = 140, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'd4639e80-809c-54b8-af3b-0f69445306b0'; -- Choma Zone
UPDATE "GuestMenuSection" SET "sortOrder" = 150, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = '75dfc08d-0705-57b2-906a-01804693fb61'; -- Little Ones Corner
