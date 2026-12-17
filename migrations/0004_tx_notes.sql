-- migrations/0004_tx_notes.sql
ALTER TABLE transactions ADD COLUMN note TEXT;
