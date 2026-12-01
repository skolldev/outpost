CREATE TABLE password_reset (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    secret_hash text NOT NULL UNIQUE,
    user_id     bigint NOT NULL UNIQUE REFERENCES app_user (id) ON DELETE CASCADE,
    created_by  bigint NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL
);

CREATE INDEX idx_password_reset_created_by ON password_reset (created_by);

ALTER TABLE app_user
    ADD COLUMN password_reset_at timestamptz,
    ADD COLUMN password_reset_by text;
