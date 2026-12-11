ALTER TABLE cake_sources ADD COLUMN backfill_cursor TEXT;
ALTER TABLE cake_sources ADD COLUMN backfill_done INTEGER NOT NULL DEFAULT 0 CHECK (backfill_done IN (0, 1));
