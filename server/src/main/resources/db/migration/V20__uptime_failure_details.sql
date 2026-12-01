-- Failed Uptime Checks explain themselves (#77): the Failure Kind, the URL
-- requested and the one redirects ended on, and for an HTTP error status a
-- short textual body excerpt and a few headers. All null on successes, so the
-- columns cost next to nothing on the common row.
--
-- incident_id ties a failed Check to the Incident it belongs to — including
-- the failures before the one that got the Incident recognised. It is set when
-- the Incident is recognised, from the failure counter, so a Monitor edit
-- (which resets the counter without a success) starts a fresh run. SET NULL,
-- not CASCADE: retention deletes a closed Incident independently of its
-- Checks, and the Check must outlive it as a lone failure rather than vanish.

ALTER TABLE uptime_check
    ADD COLUMN failure_kind     text CHECK (failure_kind IN
        ('dns', 'connection_refused', 'tls', 'timeout', 'http_status', 'other')),
    ADD COLUMN requested_url    text,
    ADD COLUMN final_url        text,
    ADD COLUMN response_excerpt text,
    ADD COLUMN response_headers jsonb,
    ADD COLUMN incident_id      bigint REFERENCES uptime_incident (id) ON DELETE SET NULL;

-- Checks recorded before capture: the Failure Kind is recoverable from the
-- stored error text (best effort — an unresolvable host used to surface as a
-- bare ConnectException, so those read connection_refused). The other new
-- columns stay null and the UI shows them as not captured.
UPDATE uptime_check SET failure_kind = CASE
        WHEN status_code IS NOT NULL OR error ~ '^HTTP [0-9]{3}$' THEN 'http_status'
        WHEN error ~ 'UnresolvedAddressException|UnknownHostException' THEN 'dns'
        WHEN error ~ 'HttpTimeoutException|HttpConnectTimeoutException' THEN 'timeout'
        WHEN error ~ 'javax\.net\.ssl\.' THEN 'tls'
        WHEN error ~ 'ConnectException' THEN 'connection_refused'
        ELSE 'other'
    END
WHERE NOT success;

ALTER TABLE uptime_check ADD CONSTRAINT uptime_check_failure_kind_iff_failed
    CHECK (success = (failure_kind IS NULL));

-- Existing Incidents claim the failed Checks between the last success before
-- they opened and the success that closed them. Best effort: history doesn't
-- record Monitor edits, so a run an edit cut short is claimed whole.
UPDATE uptime_check c SET incident_id = i.id
FROM uptime_incident i
WHERE c.monitor_id = i.monitor_id
  AND NOT c.success
  AND c.checked_at < coalesce(i.closed_at, 'infinity')
  AND c.checked_at > coalesce((SELECT max(s.checked_at) FROM uptime_check s
                               WHERE s.monitor_id = i.monitor_id AND s.success AND s.checked_at < i.opened_at),
                              '-infinity');

-- The failed-Check list: newest first per Monitor, keyset-paged.
CREATE INDEX idx_uptime_check_failed ON uptime_check (monitor_id, checked_at DESC, id DESC) WHERE NOT success;
CREATE INDEX idx_uptime_check_incident ON uptime_check (incident_id) WHERE incident_id IS NOT NULL;
