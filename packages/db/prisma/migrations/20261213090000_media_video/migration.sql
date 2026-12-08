-- Videos in the Media library (ADR-092): length and the converted files.
ALTER TABLE "MediaAsset" ADD COLUMN "durationMs" INTEGER;
ALTER TABLE "MediaAsset" ADD COLUMN "video" JSONB;
