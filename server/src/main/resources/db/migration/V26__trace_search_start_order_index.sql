CREATE INDEX IF NOT EXISTS idx_txn_start_id ON txn (start_ts DESC, id DESC);
