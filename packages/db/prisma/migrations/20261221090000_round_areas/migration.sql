CREATE TABLE "RoundArea" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "departmentCode" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RoundArea_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RoundArea_name_key" ON "RoundArea"("name");
CREATE UNIQUE INDEX "RoundArea_code_key" ON "RoundArea"("code");

ALTER TABLE "Checkpoint" ADD COLUMN "areaId" UUID;
ALTER TABLE "Checkpoint" ADD CONSTRAINT "Checkpoint_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "RoundArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The areas already typed on checkpoints become real areas, with a code made from the name
-- (Ground floor → GF, Floor 2 → F2, Kitchen → KIT), the same rule as areaCodeOf in @reberon/contracts.
INSERT INTO "RoundArea" ("id", "name", "code", "sortOrder", "isSeed", "updatedAt")
SELECT gen_random_uuid(), name, code, ord, seed, CURRENT_TIMESTAMP FROM (
WITH z AS (
  SELECT trim("zone") AS name, bool_and("isSeed") AS seed
  FROM "Checkpoint" WHERE "zone" IS NOT NULL AND trim("zone") <> '' GROUP BY trim("zone")
), w AS (
  SELECT z.name, t.word, t.ord
  FROM z, regexp_split_to_table(upper(regexp_replace(z.name, '\(.*?\)', ' ', 'g')), '[^A-Z0-9]+') WITH ORDINALITY AS t(word, ord)
  WHERE t.word <> '' AND t.word NOT IN ('THE','AND','OF','A','AN','TO','AT','IN','ON','FOR','WITH')
), c AS (
  SELECT z.name, z.seed,
    COALESCE((SELECT CASE WHEN count(*) = 1 THEN left(max(w.word), 3)
                     ELSE left(string_agg(CASE WHEN w.word ~ '^[0-9]+$' THEN w.word ELSE left(w.word, 1) END, '' ORDER BY w.ord) FILTER (WHERE w.ord <= (SELECT min(w2.ord) + 2 FROM w w2 WHERE w2.name = z.name)), 6) END
              FROM w WHERE w.name = z.name), 'AREA') AS base
  FROM z
)
SELECT name, seed, CASE WHEN rn = 1 THEN base ELSE left(base, 5) || rn END AS code, row_number() OVER (ORDER BY name) AS ord
FROM (SELECT c.*, row_number() OVER (PARTITION BY base ORDER BY name) AS rn FROM c) d
) areas;
UPDATE "Checkpoint" c SET "areaId" = a."id", "zone" = a."name" FROM "RoundArea" a WHERE trim(c."zone") = a."name";
