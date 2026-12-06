-- ADR-079: ratings & reviews. Feedback becomes a review with a 1–5 rating, categories, moderation and a public reply.

CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'HIDDEN');
CREATE TYPE "ReviewSource" AS ENUM ('DESK_TABLET', 'EMAIL_LINK', 'WHATSAPP_LINK', 'STAY_PORTAL', 'CONCIERGE');

ALTER TABLE "Feedback"
  ADD COLUMN "rating" SMALLINT NOT NULL DEFAULT 3,
  ADD COLUMN "ratings" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "title" TEXT,
  ADD COLUMN "wouldRecommend" BOOLEAN,
  ADD COLUMN "travelType" TEXT,
  ADD COLUMN "displayName" TEXT,
  ADD COLUMN "comingFrom" TEXT,
  ADD COLUMN "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "source" "ReviewSource" NOT NULL DEFAULT 'STAY_PORTAL',
  ADD COLUMN "moderatedById" UUID,
  ADD COLUMN "moderatedAt" TIMESTAMP(3),
  ADD COLUMN "rejectionReason" TEXT,
  ADD COLUMN "reply" TEXT,
  ADD COLUMN "repliedById" UUID,
  ADD COLUMN "repliedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Old three-step scores become stars; words already on the website count as approved.
UPDATE "Feedback" SET rating = CASE score WHEN 'GOOD' THEN 5 WHEN 'OK' THEN 3 ELSE 1 END;
UPDATE "Feedback" SET status = 'APPROVED', "moderatedAt" = "handledAt" WHERE "testimonialId" IS NOT NULL;
UPDATE "Feedback" f SET "comingFrom" = r."comingFrom" FROM "Reservation" r WHERE r.id = f."reservationId" AND r."comingFrom" IS NOT NULL;

CREATE INDEX "Feedback_status_allowPublic_createdAt_idx" ON "Feedback"("status", "allowPublic", "createdAt");

-- The public reviews page is content: a published page holding one "reviewWall" block, linked from the footer's Stay column.
-- Created only when no page already uses the slug; the owner can rearrange or unpublish it in the House.
DO $$
DECLARE pid UUID := gen_random_uuid(); vid UUID := gen_random_uuid(); parent UUID;
  blocks JSONB := '[{"id":"reviews-wall","type":"reviewWall","data":{"eyebrow":{"en":"Guest reviews"},"heading":{"en":"In our guests'' words"},"intro":{"en":"Every review comes from a guest who stayed with us. We publish the good and the less good, and we answer them."}}}]';
  seo JSONB := '{"title":{"en":"Guest reviews"},"description":{"en":"Ratings and reviews from guests who stayed at Reberon Hotel in Kapchorwa, on the slopes of Mount Elgon."}}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Page" WHERE slug = 'reviews') THEN
    INSERT INTO "Page" (id, slug, kind, title, status, "draftBlocks", "draftSeo", "draftVersion", "createdAt", "updatedAt")
    VALUES (pid, 'reviews', 'STANDARD', '{"en":"Reviews"}', 'PUBLISHED', blocks, seo, 1, now(), now());
    INSERT INTO "PageVersion" (id, "pageId", version, title, blocks, seo, "publishedAt")
    VALUES (vid, pid, 1, '{"en":"Reviews"}', blocks, seo, now());
    UPDATE "Page" SET "publishedVersionId" = vid WHERE id = pid;
    -- Under the footer's "Stay" column (else its first column; else on its own).
    SELECT id INTO parent FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NULL
      ORDER BY (label->>'en' = 'Stay') DESC, (url = '/accommodation') DESC, "order" LIMIT 1;
    INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, "targetId", "order", "isVisible", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), 'FOOTER_PRIMARY', parent, '{"en":"Guest reviews"}', 'PAGE', pid,
            COALESCE((SELECT max("order") + 1 FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NOT DISTINCT FROM parent), 0), true, now(), now());
  END IF;
END $$;
