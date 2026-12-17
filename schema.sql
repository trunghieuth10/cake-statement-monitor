PRAGMA foreign_keys = ON;

-- Authoritative D1 SQLite schema for Cake Statement Monitor (v2.0.0)
-- Note: Runtime ensureSchema() in src/db/queries.js automatically creates missing
-- tables and adds new columns safely on startup.

CREATE TABLE IF NOT EXISTS cake_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT,
    job_no INTEGER,
    chat_id TEXT NOT NULL,
    chat_type TEXT NOT NULL DEFAULT 'private',
    chat_title TEXT,
    encoded_id TEXT NOT NULL,
    source_url TEXT NOT NULL,
    alias_name TEXT,
    owner_name TEXT,
    account_id TEXT,
    balance INTEGER NOT NULL DEFAULT 0,
    total_income INTEGER NOT NULL DEFAULT 0,
    total_expense INTEGER NOT NULL DEFAULT 0,
    notify_type TEXT NOT NULL DEFAULT 'all',
    min_amount INTEGER NOT NULL DEFAULT 0,
    notify_enabled INTEGER NOT NULL DEFAULT 1,
    scan_interval_minutes INTEGER NOT NULL DEFAULT 5,
    notify_chat_ids TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_initial_sync INTEGER NOT NULL DEFAULT 1,
    backfill_cursor TEXT,
    backfill_done INTEGER NOT NULL DEFAULT 0,
    last_scan_at INTEGER,
    last_error TEXT,
    consecutive_errors INTEGER NOT NULL DEFAULT 0,
    webhook_url TEXT,
    webhook_headers TEXT,
    last_webhook_status TEXT,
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
    tx_type TEXT NOT NULL,
    tx_time_str TEXT NOT NULL,
    tx_timestamp INTEGER NOT NULL,
    is_refund INTEGER NOT NULL DEFAULT 0,
    notified INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE,
    UNIQUE (source_id, tx_hash)
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS user_sessions (
    jti TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    auth_method TEXT NOT NULL DEFAULT 'password',
    device_label TEXT,
    user_agent TEXT,
    ip_address TEXT,
    last_activity_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS admin_passkeys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rp_id TEXT NOT NULL,
    public_key_jwk TEXT NOT NULL,
    algorithm INTEGER NOT NULL DEFAULT -7,
    sign_count INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_used_at INTEGER
);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
    challenge TEXT PRIMARY KEY,
    purpose TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS share_links (
    id TEXT PRIMARY KEY,
    created_by_chat_id TEXT NOT NULL,
    created_by_role TEXT NOT NULL,
    created_by_name TEXT,
    created_from TEXT,
    title TEXT NOT NULL,
    source_ids TEXT NOT NULL,
    share_url TEXT NOT NULL,
    alias TEXT,
    expires_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_alias
    ON share_links(alias) WHERE alias IS NOT NULL AND revoked = 0;

CREATE TABLE IF NOT EXISTS bot_users (
    chat_id TEXT PRIMARY KEY,
    user_id TEXT,
    username TEXT,
    full_name TEXT,
    chat_type TEXT NOT NULL DEFAULT 'private',
    chat_title TEXT,
    is_blocked INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    max_sources INTEGER,
    min_scan_interval INTEGER,
    last_command TEXT,
    first_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_seen_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS scan_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL,
    log_type TEXT NOT NULL DEFAULT 'scan',
    status TEXT NOT NULL DEFAULT 'success',
    new_tx_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    error_message TEXT,
    scanned_at INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cake_sources_code
    ON cake_sources (code);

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

CREATE INDEX IF NOT EXISTS idx_tx_hash
    ON transactions (tx_hash);

CREATE INDEX IF NOT EXISTS idx_scan_logs_source_time
    ON scan_logs (source_id, scanned_at DESC);
