-- Public pages (ADR-061): "In every room" (rooms page) and the first-stay page's points become the
-- trail; facilities blocks saved as "slider" become the index. Drafts and every published version.
CREATE FUNCTION pg_temp.rb_variants(blocks jsonb, slug text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(jsonb_agg(
    CASE
      WHEN b->>'type' = 'features' AND coalesce(b->>'variant', 'grid') = 'grid' AND slug IN ('rooms', 'first-stay') THEN jsonb_set(b, '{variant}', '"trail"')
      WHEN b->>'type' = 'facilities' AND b->>'variant' = 'slider' THEN jsonb_set(b, '{variant}', '"index"')
      ELSE b
    END ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(blocks) WITH ORDINALITY AS x(b, ord)
$$;

UPDATE "Page" SET "draftBlocks" = pg_temp.rb_variants("draftBlocks", slug)
WHERE jsonb_typeof("draftBlocks") = 'array';

UPDATE "PageVersion" v SET blocks = pg_temp.rb_variants(v.blocks, p.slug)
FROM "Page" p WHERE p.id = v."pageId" AND jsonb_typeof(v.blocks) = 'array';
