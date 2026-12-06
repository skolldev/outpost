CREATE INDEX idx_issue_status_first_seen_id ON issue (status, first_seen DESC, id DESC);
CREATE INDEX idx_issue_project_status_first_seen_id ON issue (project_id, status, first_seen DESC, id DESC);
