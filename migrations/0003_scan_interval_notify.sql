-- migrations/0003_scan_interval_notify.sql
ALTER TABLE cake_sources ADD COLUMN scan_interval_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE cake_sources ADD COLUMN notify_enabled INTEGER NOT NULL DEFAULT 1;
