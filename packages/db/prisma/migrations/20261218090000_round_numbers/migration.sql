-- Every duty-round scan gets a number people can quote (RND-26-000123): the next number is
-- handed out by the database; scans already recorded are numbered in the order they arrived.
CREATE SEQUENCE "RoundScan_seq_seq";
ALTER TABLE "RoundScan" ADD COLUMN "seq" INTEGER;
UPDATE "RoundScan" s SET "seq" = n.r FROM (SELECT id, row_number() OVER (ORDER BY "receivedAt", id) AS r FROM "RoundScan") n WHERE n.id = s.id;
SELECT setval('"RoundScan_seq_seq"', COALESCE((SELECT max("seq") FROM "RoundScan"), 0) + 1, false);
ALTER TABLE "RoundScan" ALTER COLUMN "seq" SET DEFAULT nextval('"RoundScan_seq_seq"');
ALTER TABLE "RoundScan" ALTER COLUMN "seq" SET NOT NULL;
ALTER SEQUENCE "RoundScan_seq_seq" OWNED BY "RoundScan"."seq";
CREATE UNIQUE INDEX "RoundScan_seq_key" ON "RoundScan"("seq");
