-- Migration 0006: Add immutable short code identifier to cake_sources
ALTER TABLE cake_sources ADD COLUMN code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cake_sources_code ON cake_sources (code);
