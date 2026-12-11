PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS cake_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    chat_type TEXT NOT NULL DEFAULT 'private'
        CHECK (chat_type IN ('private', 'group', 'supergroup')),
    chat_title TEXT,
    encoded_id TEXT NOT NULL,
    source_url TEXT NOT NULL,
    alias_name TEXT,
    owner_name TEXT,
    account_id TEXT,
    balance INTEGER NOT NULL DEFAULT 0,
    total_income INTEGER NOT NULL DEFAULT 0,
    total_expense INTEGER NOT NULL DEFAULT 0,
    notify_type TEXT NOT NULL DEFAULT 'all'
        CHECK (notify_type IN ('all', 'income', 'expense')),
    min_amount INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
        CHECK (is_active IN (0, 1)),
    is_initial_sync INTEGER NOT NULL DEFAULT 1
        CHECK (is_initial_sync IN (0, 1)),
    last_scan_at INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (chat_id, encoded_id)
);

CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    tx_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    detail TEXT,
    amount INTEGER NOT NULL,
    tx_type TEXT NOT NULL
        CHECK (tx_type IN ('income', 'expense')),
    tx_time_str TEXT NOT NULL,
    tx_timestamp INTEGER NOT NULL,
    is_refund INTEGER NOT NULL DEFAULT 0
        CHECK (is_refund IN (0, 1)),
    notified INTEGER NOT NULL DEFAULT 0
        CHECK (notified IN (0, 1)),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE,
    UNIQUE (source_id, tx_hash)
);

CREATE TABLE IF NOT EXISTS scan_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'success'
        CHECK (status IN ('success', 'error')),
    new_tx_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    error_message TEXT,
    scanned_at INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cake_sources_active
    ON cake_sources (is_active, last_scan_at);

CREATE INDEX IF NOT EXISTS idx_cake_sources_chat
    ON cake_sources (chat_id, is_active);

CREATE INDEX IF NOT EXISTS idx_tx_chat_time
    ON transactions (chat_id, tx_timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_tx_source_time
    ON transactions (source_id, tx_timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_tx_source_type_time
    ON transactions (source_id, tx_type, tx_timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_tx_unnotified
    ON transactions (source_id, notified, tx_timestamp ASC)
    WHERE notified = 0;

CREATE INDEX IF NOT EXISTS idx_tx_hash
    ON transactions (tx_hash);

CREATE INDEX IF NOT EXISTS idx_scan_logs_source_time
    ON scan_logs (source_id, scanned_at DESC);
