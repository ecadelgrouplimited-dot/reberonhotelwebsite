-- What sets a physical room apart (view, accessible, quiet…), used by the desk's room planner. ADR-059.
ALTER TABLE "Room" ADD COLUMN "features" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
