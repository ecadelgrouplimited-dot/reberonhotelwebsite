-- ADR-075: guests see "Accommodation" instead of "Rooms". Content is data, so the live rows move too.
-- Only exact labels and /rooms links are rewritten; text the owner wrote stays as written.

-- 1. The rooms index page is served at /accommodation.
UPDATE "Page" SET slug = 'accommodation'
WHERE slug = 'rooms' AND NOT EXISTS (SELECT 1 FROM "Page" p WHERE p.slug = 'accommodation');

UPDATE "Page" SET title = jsonb_set(title::jsonb, '{en}', '"Accommodation"')
WHERE slug = 'accommodation' AND title->>'en' = 'Rooms';
UPDATE "PageVersion" v SET title = jsonb_set(v.title::jsonb, '{en}', '"Accommodation"')
FROM "Page" p WHERE v."pageId" = p.id AND p.slug = 'accommodation' AND v.title->>'en' = 'Rooms';

-- 2. Links and exact labels inside page blocks and SEO (draft and every published version).
UPDATE "Page" SET
  "draftBlocks" = replace(replace(regexp_replace("draftBlocks"::text, '"/rooms(?=["/?#])', '"/accommodation', 'g'), '"Rooms"', '"Accommodation"'), '"Explore rooms"', '"Explore accommodation"')::jsonb,
  "draftSeo" = regexp_replace("draftSeo"::text, '"/rooms(?=["/?#])', '"/accommodation', 'g')::jsonb
WHERE "draftBlocks"::text LIKE '%rooms%' OR "draftBlocks"::text LIKE '%Rooms%' OR "draftSeo"::text LIKE '%/rooms%';

UPDATE "PageVersion" SET
  blocks = replace(replace(regexp_replace(blocks::text, '"/rooms(?=["/?#])', '"/accommodation', 'g'), '"Rooms"', '"Accommodation"'), '"Explore rooms"', '"Explore accommodation"')::jsonb,
  seo = regexp_replace(seo::text, '"/rooms(?=["/?#])', '"/accommodation', 'g')::jsonb
WHERE blocks::text LIKE '%rooms%' OR blocks::text LIKE '%Rooms%' OR seo::text LIKE '%/rooms%';

-- 3. Navigation: the "Rooms" item becomes "Accommodation"; /rooms links follow.
UPDATE "NavigationItem" SET label = jsonb_set(label::jsonb, '{en}', '"Accommodation"') WHERE label->>'en' = 'Rooms';
UPDATE "NavigationItem" SET url = '/accommodation' || substr(url, 7) WHERE url = '/rooms' OR url LIKE '/rooms/%';

-- 4. Managed redirects that pointed at the old address.
UPDATE "Redirect" SET "toPath" = '/accommodation' || substr("toPath", 7) WHERE "toPath" = '/rooms' OR "toPath" LIKE '/rooms/%';

-- 5. Settings that link to /rooms (announcement bars, CTAs).
UPDATE "Setting" SET value = regexp_replace(value::text, '"/rooms(?=["/?#])', '"/accommodation', 'g')::jsonb WHERE value::text LIKE '%"/rooms%';
