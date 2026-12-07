-- An item's category is now any category from the Categories page (ADR-088), not one of six fixed values.
ALTER TABLE "InventoryItem" ALTER COLUMN "category" TYPE TEXT USING "category"::text;
DROP TYPE "InventoryCategory";

-- Every category already used by an item exists in the list (the six built-in ones, on a database where
-- the list was never opened).
INSERT INTO "ItemCategory" (id, code, name, slug, "defaultUnit", "defaultParLevel", "departmentCode", tone, "isActive", "sortOrder", "isSeed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), v.code, v.name, lower(replace(v.code, '_', '-')), v.unit, v.par, v.dept, v.tone, true, v.ord, false, now(), now()
FROM (VALUES
  ('LINEN_GYM', 'Gym & Spa Towels', 'PIECE', 50, 'HEALTH_CLUB', 'sky', 1),
  ('LINEN_ROOM', 'Room Linen & Bath Towels', 'PIECE', 80, 'HOUSEKEEPING', 'indigo', 2),
  ('CONSUMABLE', 'Guest & Cleaning Consumables', 'BOX', 25, 'HOUSEKEEPING', 'amber', 3),
  ('BEVERAGE', 'Beverages, Wines & Spirits', 'BOTTLE', 30, 'BAR', 'rose', 4),
  ('FOOD_KITCHEN', 'Kitchen Foodstuffs & Perishables', 'KG', 40, 'KITCHEN', 'emerald', 5),
  ('FIXED_ASSET', 'Fixed Assets, Furniture & Fixtures', 'UNIT', 5, 'MAINTENANCE', 'violet', 6)
) AS v(code, name, unit, par, dept, tone, ord)
WHERE NOT EXISTS (SELECT 1 FROM "ItemCategory" c WHERE c.code = v.code)
  AND NOT EXISTS (SELECT 1 FROM "ItemCategory" c WHERE c.slug = lower(replace(v.code, '_', '-')));
