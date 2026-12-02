-- The rooms block's slider is replaced by the corridor (ADR-058): saved pages that chose the
-- slider now say "corridor", in the draft and in every published version. Other blocks are untouched.
UPDATE "Page" p SET "draftBlocks" = (
  SELECT jsonb_agg(CASE WHEN b->>'type' = 'roomGrid' AND b->>'variant' = 'slider'
                        THEN jsonb_set(b, '{variant}', '"corridor"') ELSE b END ORDER BY ord)
  FROM jsonb_array_elements(p."draftBlocks") WITH ORDINALITY AS x(b, ord)
)
WHERE jsonb_typeof(p."draftBlocks") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(p."draftBlocks") b WHERE b->>'type' = 'roomGrid' AND b->>'variant' = 'slider');

UPDATE "PageVersion" v SET blocks = (
  SELECT jsonb_agg(CASE WHEN b->>'type' = 'roomGrid' AND b->>'variant' = 'slider'
                        THEN jsonb_set(b, '{variant}', '"corridor"') ELSE b END ORDER BY ord)
  FROM jsonb_array_elements(v.blocks) WITH ORDINALITY AS x(b, ord)
)
WHERE jsonb_typeof(v.blocks) = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(v.blocks) b WHERE b->>'type' = 'roomGrid' AND b->>'variant' = 'slider');
