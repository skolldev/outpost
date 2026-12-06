ALTER TABLE issue DROP CONSTRAINT issue_status_check;
ALTER TABLE issue ADD COLUMN drops_new_events boolean NOT NULL DEFAULT false;
UPDATE issue SET status = 'muted', drops_new_events = true WHERE status = 'ignored';
ALTER TABLE issue ADD CONSTRAINT issue_status_check CHECK (status IN ('unresolved', 'resolved', 'muted'));
ALTER TABLE issue ADD CONSTRAINT issue_drops_only_when_muted CHECK (status = 'muted' OR NOT drops_new_events);

ALTER TABLE issue RENAME COLUMN ignored_event_count TO dropped_event_count;
ALTER TABLE issue RENAME COLUMN last_ignored_at TO last_dropped_at;
