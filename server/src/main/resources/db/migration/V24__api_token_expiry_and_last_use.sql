ALTER TABLE api_token
    ADD COLUMN expires_at timestamptz,
    ADD COLUMN last_used_at timestamptz;
