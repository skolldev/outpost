ALTER TABLE issue DROP CONSTRAINT issue_status_check;
ALTER TABLE issue ADD CONSTRAINT issue_status_check CHECK (status IN ('unresolved', 'resolved', 'ignored'));

ALTER TABLE issue ADD COLUMN ignored_event_count bigint NOT NULL DEFAULT 0;
ALTER TABLE issue ADD COLUMN last_ignored_at timestamptz;
