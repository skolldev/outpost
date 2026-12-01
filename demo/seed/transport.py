"""Frames telemetry as Sentry envelopes and posts them to Outpost's public ingest endpoint."""

import http.client
import json
import queue
import threading
import time
import uuid
from urllib.parse import urlsplit

from world import PROJECTS

LOGS_PER_ITEM = 100  # IngestItem: SDKs ship at most this many records in one log item
ITEMS_PER_ENVELOPE = 24
BYTES_PER_ENVELOPE = 2_000_000  # well under the 4 MiB wire cap
MAX_QUEUED = 256  # generation slows to ingest's pace instead of buffering a month in memory


def _dumps(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def _item(header, payload):
    header["length"] = len(payload)
    return _dumps(header) + b"\n" + payload + b"\n"


class Sender:
    """A small pool of keep-alive connections with 429 backpressure."""

    def __init__(self, base_url, workers=6):
        self.url = urlsplit(base_url)
        self.pending = queue.Queue(MAX_QUEUED)
        self.sent = 0
        self.rejected = 0
        self.failures = []
        self.threads = [threading.Thread(target=self._run, daemon=True) for _ in range(workers)]
        for thread in self.threads:
            thread.start()

    def submit(self, project, body):
        self.pending.put((project, body))

    def close(self):
        for _ in self.threads:
            self.pending.put(None)
        for thread in self.threads:
            thread.join()
        if self.failures:
            raise RuntimeError(f"{len(self.failures)} envelopes failed, first: {self.failures[0]}")

    def _connect(self):
        return http.client.HTTPConnection(self.url.hostname, self.url.port or 80, timeout=60)

    def _run(self):
        connection = self._connect()
        while True:
            work = self.pending.get()
            if work is None:
                connection.close()
                return
            project, body = work
            path = f"/api/{project.id}/envelope/?sentry_key={project.key}&sentry_version=7"
            for attempt in range(40):
                try:
                    connection.request("POST", path, body, {"Content-Type": "application/x-sentry-envelope"})
                    response = connection.getresponse()
                    detail = response.read()
                except (http.client.HTTPException, OSError) as error:
                    connection.close()
                    connection = self._connect()
                    status, detail = 0, repr(error).encode()
                else:
                    status = response.status
                if status == 200:
                    self.sent += 1
                    break
                if status == 429 or status == 0 or status >= 500:
                    self.rejected += 1
                    time.sleep(min(0.25 * (attempt + 1), 5))
                    continue
                self.failures.append((status, detail[:300]))
                break
            else:
                self.failures.append((status, detail[:300]))


class Outbox:
    """Per-Project buffers that turn generated telemetry into bounded envelopes."""

    def __init__(self, sender):
        self.sender = sender
        self.items = {p.id: [] for p in PROJECTS}
        self.sizes = {p.id: 0 for p in PROJECTS}
        self.logs = {p.id: [] for p in PROJECTS}
        self.counts = {"events": 0, "transactions": 0, "spans": 0, "logs": 0}

    def event(self, project, event, attachment=None):
        self.counts["events"] += 1
        payload = _dumps(event)
        if attachment is None:
            self._add(project, _item({"type": "event"}, payload))
            return
        # An attachment binds to every event in its envelope, so it travels alone.
        name, content_type, content = attachment
        body = _dumps({"event_id": event["event_id"]}) + b"\n" + _item({"type": "event"}, payload) + _item(
            {"type": "attachment", "filename": name, "content_type": content_type,
             "attachment_type": "event.attachment"}, content)
        self.sender.submit(project, body)

    def transaction(self, project, transaction):
        self.counts["transactions"] += 1
        self.counts["spans"] += len(transaction.get("spans", ()))
        self._add(project, _item({"type": "transaction"}, _dumps(transaction)))

    def log(self, project, record):
        self.counts["logs"] += 1
        batch = self.logs[project.id]
        batch.append(record)
        if len(batch) >= LOGS_PER_ITEM:
            self._flush_logs(project)

    def _flush_logs(self, project):
        batch = self.logs[project.id]
        if batch:
            self.logs[project.id] = []
            self._add(project, _item(
                {"type": "log", "item_count": len(batch), "content_type": "application/vnd.sentry.items.log+json"},
                _dumps({"items": batch})))

    def _add(self, project, item):
        self.items[project.id].append(item)
        self.sizes[project.id] += len(item)
        if len(self.items[project.id]) >= ITEMS_PER_ENVELOPE or self.sizes[project.id] >= BYTES_PER_ENVELOPE:
            self._flush_items(project)

    def _flush_items(self, project):
        items = self.items[project.id]
        if items:
            header = _dumps({"event_id": uuid.uuid4().hex}) + b"\n"
            self.sender.submit(project, header + b"".join(items))
            self.items[project.id] = []
            self.sizes[project.id] = 0

    def flush(self):
        for project in PROJECTS:
            self._flush_logs(project)
            self._flush_items(project)
