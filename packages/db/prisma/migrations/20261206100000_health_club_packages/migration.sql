-- Health club packages live on the POS menu items of the Health Club outlet (one catalogue for the POS and the Health Club page).
ALTER TABLE "PosItem" ADD COLUMN "clubService" "HealthClubService", ADD COLUMN "clubDays" INTEGER;
ALTER TABLE "HealthClubMembership" ADD COLUMN "packageId" UUID, ADD COLUMN "packageName" TEXT;
ALTER TABLE "HealthClubAccessLog" ADD COLUMN "packageName" TEXT;

-- Existing pass / membership items become packages (facilities and length read from their names).
UPDATE "PosItem" i SET
  "clubDays" = CASE
    WHEN c."name" ILIKE '%pass%' OR i."name" ILIKE '%day pass%' THEN 1
    WHEN i."name" ILIKE '%annual%' OR i."name" ILIKE '%year%' THEN 365
    WHEN i."name" ILIKE '%quarter%' THEN 90
    ELSE 30 END,
  "clubService" = CASE
    WHEN i."name" ILIKE '%steam%' AND i."name" ILIKE '%sauna%' THEN 'STEAM_SAUNA'::"HealthClubService"
    WHEN i."name" ILIKE '%steam%' THEN 'STEAM_ONLY'::"HealthClubService"
    WHEN i."name" ILIKE '%sauna%' THEN 'SAUNA_ONLY'::"HealthClubService"
    WHEN i."name" ILIKE '%full%' THEN 'FULL_COMBO'::"HealthClubService"
    WHEN i."name" ILIKE '%gym%' OR i."name" ILIKE '%class%' THEN 'GYM_ONLY'::"HealthClubService"
    ELSE 'FULL_COMBO'::"HealthClubService" END
FROM "PosCategory" c JOIN "PosOutlet" o ON o."id" = c."outletId"
WHERE i."categoryId" = c."id" AND o."type" = 'HEALTH_CLUB' AND (c."name" ILIKE '%pass%' OR c."name" ILIKE '%member%' OR c."name" ILIKE '%package%');
