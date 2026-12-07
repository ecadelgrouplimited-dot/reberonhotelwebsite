-- The Gallery: photographs chosen from the Media library, in the order the House sets.
CREATE TABLE "GalleryAlbum" (
  "id" UUID NOT NULL,
  "slug" TEXT NOT NULL,
  "title" JSONB NOT NULL DEFAULT '{}',
  "blurb" JSONB,
  "order" INTEGER NOT NULL DEFAULT 0,
  "isVisible" BOOLEAN NOT NULL DEFAULT true,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryAlbum_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GalleryAlbum_slug_key" ON "GalleryAlbum"("slug");

CREATE TABLE "GalleryItem" (
  "id" UUID NOT NULL,
  "mediaId" UUID NOT NULL,
  "albumId" UUID,
  "caption" JSONB,
  "order" INTEGER NOT NULL DEFAULT 0,
  "featured" BOOLEAN NOT NULL DEFAULT false,
  "isVisible" BOOLEAN NOT NULL DEFAULT true,
  "isSeed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GalleryItem_mediaId_key" ON "GalleryItem"("mediaId");
CREATE INDEX "GalleryItem_albumId_order_idx" ON "GalleryItem"("albumId", "order");
CREATE INDEX "GalleryItem_isVisible_order_idx" ON "GalleryItem"("isVisible", "order");
ALTER TABLE "GalleryItem" ADD CONSTRAINT "GalleryItem_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GalleryItem" ADD CONSTRAINT "GalleryItem_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "GalleryAlbum"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Linked from the footer's "Stay" column, the header and the phone menu, right after Facilities (only when nothing already points at /gallery).
DO $$
DECLARE parent UUID; ord INT; m "NavMenuKey";
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "NavigationItem" WHERE url = '/gallery') THEN
    SELECT id INTO parent FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NULL
      ORDER BY (label->>'en' = 'Stay') DESC, (url = '/accommodation') DESC, "order" LIMIT 1;
    INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, url, "order", "isVisible", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), 'FOOTER_PRIMARY', parent, '{"en":"Gallery"}', 'URL', '/gallery',
            COALESCE((SELECT max("order") + 1 FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NOT DISTINCT FROM parent), 0), true, now(), now());
    FOREACH m IN ARRAY ARRAY['HEADER', 'MOBILE']::"NavMenuKey"[] LOOP
      ord := NULL;
      SELECT "order" + 1 INTO ord FROM "NavigationItem" WHERE menu = m AND "parentId" IS NULL AND url = '/facilities' LIMIT 1;
      IF ord IS NOT NULL THEN
        UPDATE "NavigationItem" SET "order" = "order" + 1 WHERE menu = m AND "parentId" IS NULL AND "order" >= ord;
        INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, url, "order", "isVisible", "createdAt", "updatedAt")
        VALUES (gen_random_uuid(), m, NULL, '{"en":"Gallery"}', 'URL', '/gallery', ord, true, now(), now());
      END IF;
    END LOOP;
  END IF;
END $$;
