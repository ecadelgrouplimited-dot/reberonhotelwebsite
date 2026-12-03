-- Destination cards saved as "slider" become postcards (ADR-061). Drafts and published versions.
CREATE FUNCTION pg_temp.rb_postcards(blocks jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(jsonb_agg(CASE WHEN b->>'type' = 'destinationCards' AND b->>'variant' = 'slider' THEN jsonb_set(b, '{variant}', '"postcards"') ELSE b END ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(blocks) WITH ORDINALITY AS x(b, ord)
$$;
UPDATE "Page" SET "draftBlocks" = pg_temp.rb_postcards("draftBlocks") WHERE jsonb_typeof("draftBlocks") = 'array';
UPDATE "PageVersion" SET blocks = pg_temp.rb_postcards(blocks) WHERE jsonb_typeof(blocks) = 'array';
