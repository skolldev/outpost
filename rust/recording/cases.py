#!/usr/bin/env python3
"""Prints the requests to record, one JSON object per line, for `rust-anything app record --inputs`.

The order matters: one server answers them all, so reads of the seed come first, then writes, then ingest.
`cursors.json` holds second-page cursors, which `cursors.py` collects from a running server.
"""

import base64
import gzip
import hashlib
import hmac
import io
import json
import pathlib
import sys
import urllib.parse
import uuid
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
FIXTURES = HERE.parent.parent / "server/src/test/resources"
CURSORS_FILE = HERE / "cursors.json"
CURSORS = json.loads(CURSORS_FILE.read_text()) if CURSORS_FILE.exists() else {}

WINDOW = "from=2026-01-05T00:00:00Z&to=2026-01-20T00:00:00Z"
KEY, KEY_OFF, KEY_WEB, KEY_DOOMED = "a1" * 16, "a2" * 16, "b1" * 16, "d1" * 16
READ, TUI, ARTIFACTS, EXPIRED, FRESH = ("outpost_recording_" + n for n in ("read", "tui", "artifacts", "expired", "fresh"))

requests = []


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def session(email, role, expiry=4102444800, secret=b"\x11" * 32):
    payload = f"{b64(email.encode())}.{b64(role.encode())}.{expiry}"
    return f"outpost_session={payload}.{b64(hmac.new(secret, payload.encode(), hashlib.sha256).digest())}"


ADMIN, MEMBER = session("admin@local", "admin"), session("member@local", "member")


def md5(text):
    return hashlib.md5(text.encode()).hexdigest()


def add(name, method, path, headers=None, body=None):
    case = {"name": f"{len(requests) + 1:03d}-{name}", "method": method, "path": path, "headers": headers or {}}
    if isinstance(body, bytes):
        case["body_base64"] = base64.b64encode(body).decode()
    elif body is not None:
        case["body"] = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
    requests.append(case)


def ui(name, method, path, body=None, who=ADMIN, **headers):
    sent = {"Cookie": who} if who else {}
    if body is not None:
        sent["Content-Type"] = "application/json"
    add(name, method, path if path.startswith("/api/") else "/api/internal" + path, {**sent, **headers}, body)


def get(name, path, **kw):
    ui(name, "GET", path, **kw)


def bearer(name, method, path, token, body=None, **headers):
    sent = {"Authorization": f"Bearer {token}"} if token else {}
    if body is not None:
        sent.setdefault("Content-Type", "application/json")
    add(name, method, path, {**sent, **headers}, body)


def q(text):
    return urllib.parse.quote(text, safe="")


def page_two(name, first_path):
    if name in CURSORS:
        joined = first_path + ("&" if "?" in first_path else "?") + "cursor=" + CURSORS[name]
        get(name + "-page-2", joined)


# --- Public surface, static files, routing -------------------------------------------------------------------------

add("healthz", "GET", "/healthz")
add("readyz", "GET", "/readyz")
add("root", "GET", "/")
add("spa-route", "GET", "/issues/12?project=1")
add("spa-invite", "GET", "/invite/secret")
add("spa-reset", "GET", "/reset/secret")
add("asset-js", "GET", "/main-TESTHASH.js")
add("asset-js-gzip", "GET", "/main-TESTHASH.js", {"Accept-Encoding": "gzip"})
add("asset-missing", "GET", "/nope.js")
add("asset-head", "HEAD", "/main-TESTHASH.js")
add("favicon", "GET", "/favicon.ico")
add("post-to-spa", "POST", "/issues")
add("traversal", "GET", "/..%2f..%2fetc/passwd")
add("double-slash", "GET", "//api/internal/projects")
add("unknown-api-anonymous", "GET", "/api/internal/nope")
add("unknown-api-public", "GET", "/api/nope")
add("actuator-on-main-port", "GET", "/actuator/health")
get("unknown-api", "/nope")
get("trailing-slash", "/projects/")
ui("wrong-method", "PUT", "/projects", {})
ui("options", "OPTIONS", "/projects")
ui("wrong-method-one-allowed", "PUT", "/outpost-version", {})
get("not-acceptable", "/projects", Accept="application/xml")
get("version", "/outpost-version")
bearer("version-tui", "GET", "/api/tui/outpost-version", TUI)
add("self-monitoring", "GET", "/api/internal/self-monitoring")

# --- Sessions ------------------------------------------------------------------------------------------------------

add("me-anonymous", "GET", "/api/internal/auth/me")
get("me-admin", "/auth/me")
get("me-member", "/auth/me", who=MEMBER)
get("me-deleted-user", "/auth/me", who=session("gone@local", "admin"))
get("me-expired", "/auth/me", who=session("admin@local", "admin", 1700000000))
get("me-other-secret", "/auth/me", who=session("admin@local", "admin", secret=b"x" * 32))
get("me-garbage", "/auth/me", who="outpost_session=a.b.c.d")
get("me-three-parts", "/auth/me", who="outpost_session=a.b.c")
get("me-padded-signature", "/auth/me", who=ADMIN + "=")
get("me-two-cookies", "/auth/me", who="theme=dark; " + MEMBER)
login = "/api/internal/auth/login"
ui("login", "POST", login, {"email": "admin@local", "password": "change-me"}, who=None)
ui("login-case", "POST", login, {"email": "ADMIN@Local", "password": "change-me"}, who=None)
ui("login-wrong", "POST", login, {"email": "admin@local", "password": "nope"}, who=None)
ui("login-unknown", "POST", login, {"email": "who@local", "password": "nope"}, who=None)
ui("login-missing", "POST", login, {"email": "admin@local"}, who=None)
ui("login-malformed", "POST", login, "{", who=None)
ui("login-empty", "POST", login, "", who=None)
ui("login-array", "POST", login, "[]", who=None)
ui("login-null", "POST", login, "null", who=None)
add("login-form", "POST", login, {"Content-Type": "application/x-www-form-urlencoded"}, "email=a&password=b")
get("reset-notice", "/auth/password-reset-notice")
ui("logout", "POST", "/auth/logout")
ui("logout-anonymous", "POST", "/auth/logout", who=None)
ui("password-missing", "POST", "/auth/password", {"new_password": "long enough 1"})
ui("password-short", "POST", "/auth/password", {"current_password": "change-me", "new_password": "short"})
ui("password-wrong", "POST", "/auth/password", {"current_password": "nope", "new_password": "long enough 1"})

# --- Reads for the UI ----------------------------------------------------------------------------------------------

get("projects", "/projects")
get("projects-member", "/projects", who=MEMBER)
add("projects-token", "GET", "/api/internal/projects", {"Authorization": f"Bearer {READ}"})
get("project-environments", "/projects/1/environments")
get("project-environments-none", "/projects/99/environments")
get("environments-all", "/projects/environments")
get("environments-two", "/projects/environments?project=1&project=2")
get("environments-comma", "/projects/environments?project=1,2")
get("environments-bad", "/projects/environments?project=x")
get("project-keys", "/projects/1/keys")
get("project-id-not-a-number", "/projects/abc/keys")

for name, query in {
    "default": "", "sort-first": "sort=first_seen", "sort-count": "sort=event_count", "sort-bad": "sort=nope",
    "resolved": "status=resolved", "muted": "status=muted", "status-bad": "status=nope", "status-blank": "status=",
    "project": "project=2", "projects": "project=1&project=2", "project-blank": "project=", "project-hex": "project=0x2",
    "environment": "environment=staging", "environment-comma": "environment=eu,west",
    "environment-comma-twice": "environment=eu,west&environment=preview", "release": "release=" + q("shop@1.1.0"),
    "window": WINDOW, "window-early": "from=2026-01-05T00:00:00Z&to=2026-01-07T00:00:00Z",
    "event-window": "event_from=2026-01-08T00:00:00Z&event_to=2026-01-08T12:00:00Z",
    "from-epoch": "from=1767600000", "from-offset": "from=" + q("2026-01-08T01:00:00+01:00"), "from-bad": "from=yesterday",
    "query": "query=order", "query-percent": "query=" + q("100%"), "query-underscore": "query=_", "query-backslash": "query=" + q("\\"),
    "query-unicode": "query=" + q("ÜNÏ"), "query-blank": "query=%20", "cursor-bad": "cursor=nope", "cursor-blank": "cursor=",
    "cursor-foreign": "cursor=" + b64(b"abc|1"), "unknown-parameter": "nope=1",
}.items():
    get("issues-" + name, "/issues" + ("?" + query if query else ""))
page_two("issues", "/issues")
page_two("issues-by-count", "/issues?sort=event_count")
page_two("issues-by-first", "/issues?sort=first_seen")

for issue in (1, 2, 3, 5, 6, 7, 999):
    get(f"issue-{issue}", f"/issues/{issue}")
get("issue-id-text", "/issues/abc")
get("issue-id-too-big", "/issues/99999999999999999999")
get("frequency", "/issues/1/frequency?" + WINDOW)
get("frequency-short", "/issues/1/frequency?from=2026-01-08T00:00:00Z&to=2026-01-08T06:00:00Z")
get("frequency-environment", "/issues/1/frequency?environment=staging&" + WINDOW)
get("frequency-reversed", "/issues/1/frequency?from=2026-01-09T00:00:00Z&to=2026-01-08T00:00:00Z")
get("frequency-missing", "/issues/999/frequency")
get("issue-events", "/issues/1/events")
page_two("issue-events", "/issues/1/events")
get("issue-events-environment", "/issues/1/events?environment=staging")
get("issue-events-none", "/issues/999/events")
get("issue-events-cursor-bad", "/issues/1/events?cursor=!!")
EVENT = str(uuid.UUID(md5("event1-30")))
get("event", f"/events/{EVENT}")
get("event-first", f"/events/{uuid.UUID(md5('event1-1'))}")
get("event-last", f"/events/{uuid.UUID(md5('event1-60'))}")
get("event-environment", f"/events/{EVENT}?environment=staging")
get("event-gzip", f"/events/{EVENT}", **{"Accept-Encoding": "gzip"})
get("event-missing", "/events/00000000-0000-0000-0000-000000000000")
get("event-short-uuid", "/events/1-1-1-1-1")
get("event-no-dashes", f"/events/{md5('event1-30')}")
get("event-bad", "/events/nope")

for name, query in {
    "window": WINDOW, "asc": "order=asc&" + WINDOW, "order-bad": "order=up", "default": "", "project": "project=2&" + WINDOW,
    "levels": "level=error&level=fatal&" + WINDOW, "level-unknown": "level=nope&" + WINDOW, "trace": "trace_id=" + md5("trace3"),
    "release": "release=" + q("web@7") + "&" + WINDOW, "query": "query=" + q("order 11") + "&" + WINDOW,
    "query-percent": "query=" + q("100%_") + "&" + WINDOW, "attr": "attr=order.id=3&" + WINDOW, "attr-float": "attr=ratio=1.50&" + WINDOW,
    "attr-exponent": "attr=order.id=3e0&" + WINDOW, "attr-text": "attr=order.text=3&" + WINDOW, "attr-bool": "attr=ok=true&" + WINDOW,
    "attr-present": "attr=rare&" + WINDOW, "attr-equals-in-value": "attr=" + q("rare=x=y") + "&" + WINDOW,
    "attr-comma": "attr=order.id=3,ok=false&" + WINDOW, "attr-not": "attr_not=ok=true&attr_not=order.id=3&" + WINDOW,
    "attr-huge": "attr=order.id=1e400000&" + WINDOW, "attr-blank": "attr=&" + WINDOW, "cursor-bad": "cursor=x",
}.items():
    get("logs-" + name, "/logs" + ("?" + query if query else ""))
page_two("logs", "/logs?" + WINDOW)
page_two("logs-asc", "/logs?order=asc&" + WINDOW)
get("timeline", "/logs/timeline?" + WINDOW)
get("timeline-hour", "/logs/timeline?from=2026-01-06T00:00:00Z&to=2026-01-06T01:00:00Z")
get("timeline-filtered", "/logs/timeline?level=error&project=1&attr=order.id=4&" + WINDOW)
get("timeline-reversed", "/logs/timeline?from=2026-01-09T00:00:00Z&to=2026-01-08T00:00:00Z")
get("attribute-keys", "/logs/attribute-keys")
get("attribute-keys-from", "/logs/attribute-keys?project=1&from=2026-01-11T00:00:00Z")
for key in ("order.id", "ratio", "rare", "list", "nope", ""):
    get("attribute-values-" + (key.replace(".", "-") or "blank"), f"/logs/attribute-values?key={key}&{WINDOW}")
get("attribute-values-filtered", f"/logs/attribute-values?key=order.id&attr=ok=true&level=info&{WINDOW}")
get("attribute-values-no-key", "/logs/attribute-values")

for name, query in {
    "window": WINDOW, "project": "project=1&" + WINDOW, "environment": "environment=staging&" + WINDOW, "release": "release=" + q("web@7") + "&" + WINDOW,
    "query": "query=orders&" + WINDOW, "query-percent": "query=" + q("100%") + "&" + WINDOW, "name-op": "name=" + q("POST /orders") + "&op=http.server&" + WINDOW,
    "no-op": "no_op=true&" + WINDOW, "durations": "min_duration=100&max_duration=200.5&" + WINDOW, "duration-bad": "min_duration=slow",
    "duration-nan": "min_duration=NaN&" + WINDOW, "errors": "has_errors=true&" + WINDOW, "no-errors": "has_errors=false&" + WINDOW,
    "bool-yes": "has_errors=yes&" + WINDOW, "bool-bad": "has_errors=maybe&" + WINDOW, "cursor-bad": "cursor=x&" + WINDOW, "default": "",
}.items():
    get("traces-" + name, "/traces" + ("?" + query if query else ""))
page_two("traces", "/traces?" + WINDOW)
for number in (0, 1, 3):
    get(f"trace-{number}", f"/traces/{md5(f'trace{number}')}")
get("trace-missing", "/traces/nope")

for name, query in {
    "window": WINDOW, "sort-p95": "sort=p95&" + WINDOW, "sort-count": "sort=count&" + WINDOW, "sort-bad": "sort=nope", "project": "project=2&" + WINDOW,
    "filters": "environment=production&release=" + q("shop@1.0.0") + "&query=orders&" + WINDOW, "default": "", "too-long": "from=2020-01-01T00:00:00Z",
}.items():
    get("groups-" + name, "/transaction-groups" + ("?" + query if query else ""))
for name, query in {
    "": "project=1&name=" + q("GET /orders/{id}") + "&op=http.server&" + WINDOW, "-no-op": "project=2&name=" + q("nightly 100%") + "&" + WINDOW,
    "-other-project": "project=1&name=" + q("nightly 100%") + "&" + WINDOW, "-none": "project=1&name=nope&" + WINDOW, "-blank": "project=1&name=%20",
    "-no-name": "project=1", "-no-project": "name=x",
}.items():
    get("group-detail" + name, "/transaction-groups/detail?" + query)

get("releases", "/releases?project=1")
get("releases-web", "/releases?project=2")
get("releases-no-project", "/releases")
get("release", "/releases/release?project=1&version=" + q("shop@1.1.0"))
get("release-environment", "/releases/release?project=1&environment=staging&version=" + q("shop@1.0.0"))
get("release-uploaded", "/releases/release?project=1&version=uploaded+only")
get("release-missing", "/releases/release?project=1&version=nope")
get("comparison", "/releases/release/comparison?project=1&version=" + q("shop@1.1.0"))
get("comparison-baseline", "/releases/release/comparison?project=1&version=" + q("shop@1.0.0") + "&baseline=" + q("shop@1.1.0"))
get("comparison-environment", "/releases/release/comparison?project=1&environment=production&version=" + q("shop@1.1.0"))
get("comparison-baseline-bad", "/releases/release/comparison?project=1&baseline=nope&version=" + q("shop@1.1.0"))
get("comparison-missing", "/releases/release/comparison?project=1&version=nope")
get("artifacts-none", "/releases/release/artifacts?project=1&version=" + q("shop@1.0.0"))

get("monitors", "/uptime/monitors")
get("uptime-overview", "/uptime/overview")
get("uptime-overview-filtered", "/uptime/overview?project=2&environment=preview")
get("monitor-overview", "/uptime/monitors/2/overview")
get("monitor-overview-missing", "/uptime/monitors/99/overview")
get("incidents", "/uptime/monitors/1/incidents")
get("incidents-day", "/uptime/monitors/1/incidents?day=2026-01-10")
get("incidents-other-day", "/uptime/monitors/1/incidents?day=2026-01-11")
get("incidents-day-bad", "/uptime/monitors/1/incidents?day=10.1.2026")
get("failed-checks", "/uptime/monitors/1/failed-checks")
get("failed-checks-cursor", "/uptime/monitors/1/failed-checks?cursor=" + b64(b"2098-01-01T00:00:00Z|5"))
get("failed-checks-incident", "/uptime/monitors/2/failed-checks?incident_id=2")
get("failed-checks-day", "/uptime/monitors/2/failed-checks?day=2026-01-14")
get("failed-checks-cursor-bad", "/uptime/monitors/1/failed-checks?cursor=x")
get("channels", "/notifications/channels")
get("channels-member", "/notifications/channels", who=MEMBER)
get("channel-history", "/notifications/channels/1/history")
get("channel-history-missing", "/notifications/channels/99/history")
get("retention", "/settings/data-retention")
get("retention-member", "/settings/data-retention", who=MEMBER)
get("users", "/users")
get("users-member", "/users", who=MEMBER)
get("tokens", "/tokens")
get("tokens-member", "/tokens", who=MEMBER)
get("system-health-member", "/system-health", who=MEMBER)

# --- The TUI, the Agent API and MCP's refusals ---------------------------------------------------------------------

for name, path in {
    "projects": "/projects", "environments": "/environments", "environments-two": "/environments?project=1&project=2", "logs": "/logs",
    "logs-filtered": "/logs?project=1&level=error&query=order", "issues": "/issues", "issues-filtered": "/issues?project=1&environment=staging",
    "issues-resolved": "/issues?status=resolved", "issues-status-bad": "/issues?status=nope", "issue": "/issues/2", "issue-missing": "/issues/999",
}.items():
    bearer("tui-" + name, "GET", "/api/tui" + path, TUI)
bearer("tui-read-only-token", "GET", "/api/tui/issues", READ)
bearer("tui-patch-read-only-token", "PATCH", "/api/tui/issues/2", READ, {"status": "resolved"})
for name, token in {"none": None, "unknown": "nope", "expired": EXPIRED, "artifacts": ARTIFACTS}.items():
    bearer("tui-token-" + name, "GET", "/api/tui/projects", token)
    bearer("agent-token-" + name, "GET", "/api/agent", token)
    bearer("mcp-token-" + name, "POST", "/mcp", token, {"jsonrpc": "2.0", "id": 1, "method": "ping"})
add("tui-basic-auth", "GET", "/api/tui/projects", {"Authorization": "Basic YTpi"})
add("tui-lowercase-bearer", "GET", "/api/tui/projects", {"Authorization": f"bearer {TUI}"})
get("agent-with-session", "/api/agent")
bearer("agent", "GET", "/api/agent", READ)

PERIOD = {"from": "2026-01-05T00:00:00Z", "to": "2026-01-20T00:00:00Z"}
RECENT = {"from": "P30D"}
AGENT = {
    "projects": ("list_projects", {}),
    "issues": ("list_issues", PERIOD), "issues-limit": ("list_issues", {**PERIOD, "limit": 3}),
    "issues-filtered": ("list_issues", {**PERIOD, "project_slugs": ["shop"], "environments": ["staging"], "status": "unresolved", "sort": "events_received_all_time"}),
    "issues-title": ("list_issues", {**PERIOD, "title_contains": "100%"}), "issues-unknown-project": ("list_issues", {"project_slugs": ["nope"]}),
    "issues-duration": ("list_issues", {"from": "P3D", "to": "2026-01-10T00:00:00Z"}), "issues-from-bad": ("list_issues", {"from": "yesterday"}),
    "issues-reversed": ("list_issues", {"from": PERIOD["to"], "to": PERIOD["from"]}), "issues-limit-zero": ("list_issues", {**PERIOD, "limit": 0}),
    "issues-limit-huge": ("list_issues", {**PERIOD, "limit": 1000}), "issues-limit-text": ("list_issues", {**PERIOD, "limit": "3"}),
    "issues-limit-float": ("list_issues", {**PERIOD, "limit": 1e10}), "issues-status-bad": ("list_issues", {"status": "open"}),
    "issues-unknown-input": ("list_issues", {"nope": 1}), "issues-cursor-bad": ("list_issues", {"cursor": "x"}),
    "issues-list-as-text": ("list_issues", {**PERIOD, "project_slugs": "shop"}),
    "issue": ("get_issue", {"issue_id": 1, **PERIOD}), "issue-text-id": ("get_issue", {"issue_id": "2", **PERIOD}),
    "issue-environment": ("get_issue", {"issue_id": 1, "environment": "staging", "log_window_minutes": 60, **PERIOD}),
    "issue-missing": ("get_issue", {"issue_id": 999}), "issue-no-id": ("get_issue", {}),
    "event": ("get_event_payload", {"event_id": EVENT}), "event-keys": ("get_event_payload", {"event_id": EVENT, "keys": ["exception", "big", "nope"]}),
    "event-bad": ("get_event_payload", {"event_id": "nope"}), "event-missing": ("get_event_payload", {"event_id": "0" * 32}),
    "logs": ("list_log_records", {**PERIOD, "limit": 5}), "logs-filtered": ("list_log_records", {**PERIOD, "levels": ["error"], "attribute_filters": ["order.id=4"], "body_contains": "order"}),
    "logs-excluded": ("list_log_records", {**PERIOD, "excluded_attribute_values": ["ok=true"], "limit": 2}), "logs-level-bad": ("list_log_records", {"levels": ["loud"]}),
    "log-keys": ("list_log_attribute_keys", {"from": PERIOD["from"]}), "log-values": ("list_log_attribute_values", {"key": "order.id", **PERIOD}),
    "log-values-no-key": ("list_log_attribute_values", {}),
    "trace": ("get_trace", {"trace_id": md5("trace3")}), "trace-missing": ("get_trace", {"trace_id": "0" * 32}), "trace-bad": ("get_trace", {"trace_id": "XYZ"}),
    "performance": ("performance_overview", PERIOD), "performance-sort": ("performance_overview", {**PERIOD, "sort": "p95_ms", "limit": 2}),
    "transactions": ("list_transactions", {"project_slug": "shop", "name": "GET /orders/{id}", **PERIOD}),
    "transactions-by-start": ("list_transactions", {"project_slug": "shop", "name": "GET /orders/{id}", "sort": "start_ts", "limit": 2, **PERIOD}),
    "transactions-none": ("list_transactions", {"project_slug": "shop", "name": "nope", **PERIOD}),
    "monitors": ("list_uptime_monitors", {}), "monitors-days": ("list_uptime_monitors", {"days": 30, "project_slugs": ["web"]}), "monitors-days-bad": ("list_uptime_monitors", {"days": 0}),
    "incidents": ("list_uptime_incidents", RECENT), "incidents-monitor": ("list_uptime_incidents", {"monitor_id": 2, **RECENT}),
    "failed-checks": ("list_failed_uptime_checks", {"monitor_id": 1, "limit": 3, **RECENT}), "failed-checks-missing": ("list_failed_uptime_checks", {"monitor_id": 99}),
}
for name, (tool, arguments) in AGENT.items():
    bearer("agent-" + name, "POST", "/api/agent/tools/" + tool, READ, arguments)
for name, (tool, arguments) in CURSORS.get("agent", {}).items():
    bearer(f"agent-{name}-page-2", "POST", "/api/agent/tools/" + tool, READ, arguments)
bearer("agent-unknown-tool", "POST", "/api/agent/tools/nope", READ, {})
bearer("agent-malformed", "POST", "/api/agent/tools/list_issues", READ, "{")
bearer("agent-array", "POST", "/api/agent/tools/list_issues", READ, "[]")
bearer("agent-empty", "POST", "/api/agent/tools/list_issues", READ, "")
add("agent-text-body", "POST", "/api/agent/tools/list_issues", {"Authorization": f"Bearer {READ}", "Content-Type": "text/plain"}, "{}")

FIRST_WRITE = len(requests)

# --- Writes --------------------------------------------------------------------------------------------------------

ui("project-create", "POST", "/projects", {"slug": "new-one", "name": "  New One ", "platform": "go"})
ui("project-create-no-name", "POST", "/projects", {"slug": "plain"})
ui("project-create-slug-taken", "POST", "/projects", {"slug": "shop", "name": "Other"})
ui("project-create-name-taken", "POST", "/projects", {"slug": "other", "name": "SHOP"})
ui("project-create-slug-bad", "POST", "/projects", {"slug": "Not A Slug"})
ui("project-create-name-long", "POST", "/projects", {"slug": "long", "name": "é" * 65})
ui("project-create-name-emoji", "POST", "/projects", {"slug": "emoji", "name": "😀" * 33})
ui("project-create-slug-number", "POST", "/projects", {"slug": 12345})
ui("project-create-unknown-field", "POST", "/projects", {"slug": "extra", "nope": {"a": [1]}})
ui("project-create-duplicate-keys", "POST", "/projects", '{"slug":"first-slug","slug":"second-slug"}')
ui("project-create-member", "POST", "/projects", {"slug": "member"}, who=MEMBER)
ui("project-create-member-malformed", "POST", "/projects", "{", who=MEMBER)
ui("project-patch-name", "PATCH", "/projects/3", {"name": "Renamed"})
ui("project-patch-platform", "PATCH", "/projects/3", {"platform": "ruby"})
ui("project-patch-nothing", "PATCH", "/projects/3", {})
ui("project-patch-blank", "PATCH", "/projects/3", {"name": " "})
ui("project-patch-taken", "PATCH", "/projects/3", {"name": "shop"})
ui("project-patch-missing", "PATCH", "/projects/99", {"name": "x"})
ui("key-create", "POST", "/projects/3/keys")
ui("key-create-missing", "POST", "/projects/99/keys")
ui("key-disable", "PATCH", "/projects/3/keys/5", {"is_active": False})
ui("key-text-boolean", "PATCH", "/projects/3/keys/5", {"is_active": "true"})
ui("key-empty", "PATCH", "/projects/3/keys/5", {})
ui("key-wrong-project", "PATCH", "/projects/2/keys/1", {"is_active": False})
ui("project-delete-member", "DELETE", "/projects/4", who=MEMBER)

ui("issue-resolve", "PATCH", "/issues/2", {"status": "resolved"})
ui("issue-mute-dropping", "PATCH", "/issues/3", {"status": "muted", "drops_new_events": True})
ui("issue-unmute", "PATCH", "/issues/5", {"status": "unresolved"})
ui("issue-drop-unmuted", "PATCH", "/issues/6", {"drops_new_events": True})
ui("issue-drop-not-boolean", "PATCH", "/issues/6", {"drops_new_events": "yes"})
ui("issue-status-bad", "PATCH", "/issues/6", {"status": "closed"})
ui("issue-status-number", "PATCH", "/issues/6", {"status": 1})
ui("issue-patch-empty", "PATCH", "/issues/6", {})
ui("issue-patch-missing", "PATCH", "/issues/999", {"status": "resolved"})
ui("issue-patch-member", "PATCH", "/issues/8", {"status": "resolved"}, who=MEMBER)
bearer("tui-patch", "PATCH", "/api/tui/issues/9", TUI, {"status": "muted"})
bearer("tui-patch-again", "PATCH", "/api/tui/issues/9", TUI, {"status": "unresolved"})
bearer("tui-patch-drops", "PATCH", "/api/tui/issues/9", TUI, {"status": "muted", "drops_new_events": True})
bearer("tui-patch-bad", "PATCH", "/api/tui/issues/9", TUI, {"status": "x"})
bearer("tui-patch-missing", "PATCH", "/api/tui/issues/999", TUI, {"status": "resolved"})

monitor = {"project_id": 1, "environment": "production", "url": "https://new.invalid/up", "interval_seconds": 300}
ui("monitor-create", "POST", "/uptime/monitors", monitor)
ui("monitor-create-timeout", "POST", "/uptime/monitors", {**monitor, "timeout_seconds": 30})
for name, change in {
    "no-project": {"project_id": None}, "project-missing": {"project_id": 99}, "no-environment": {"environment": " "}, "no-url": {"url": ""},
    "url-ftp": {"url": "ftp://x/"}, "url-space": {"url": "https://a b/"}, "url-no-host": {"url": "https:///x"}, "url-underscore": {"url": "https://my_host/"},
    "url-unicode": {"url": "https://zürich.example/"}, "interval": {"interval_seconds": 61}, "interval-text": {"interval_seconds": "60"},
    "interval-float": {"interval_seconds": 60.9}, "timeout-bad": {"timeout_seconds": 31},
}.items():
    ui("monitor-create-" + name, "POST", "/uptime/monitors", {**monitor, **change})
ui("monitor-create-member", "POST", "/uptime/monitors", monitor, who=MEMBER)
ui("monitor-update", "PUT", "/uptime/monitors/3", {**monitor, "project_id": 2, "environment": "preview", "interval_seconds": 900})
ui("monitor-update-missing", "PUT", "/uptime/monitors/99", monitor)
ui("monitor-delete", "DELETE", "/uptime/monitors/3")
ui("monitor-delete-missing", "DELETE", "/uptime/monitors/99")
ui("monitor-test-url-bad", "POST", "/uptime/monitors/test", {"url": "nope"})
ui("monitor-test-timeout-bad", "POST", "/uptime/monitors/test", {"url": "https://x.invalid/", "timeout_seconds": 0})

channel = {"name": "Hook", "type": "generic_json", "url": "https://hooks.invalid/a", "triggers": ["incident_started"]}
ui("channel-create", "POST", "/notifications/channels", channel)
ui("channel-create-full", "POST", "/notifications/channels", {**channel, "type": "teams", "enabled": False, "project_filter": [1, 2], "environment_filter": ["eu,west", "production"]})
for name, change in {
    "no-name": {"name": ""}, "type": {"type": "slack"}, "no-triggers": {"triggers": []}, "trigger": {"triggers": ["boom"]}, "no-url": {"url": None},
    "url": {"url": "::"}, "url-scheme": {"url": "ftp://x/"}, "url-host": {"url": "http:///x"},
}.items():
    ui("channel-create-bad-" + name, "POST", "/notifications/channels", {**channel, **change})
ui("channel-update", "PUT", "/notifications/channels/3", {**channel, "name": "Hook 2", "triggers": ["incident_resolved", "incident_started"]})
ui("channel-update-missing", "PUT", "/notifications/channels/99", channel)
ui("channel-test-disabled", "POST", "/notifications/channels/2/test")
ui("channel-test-missing", "POST", "/notifications/channels/99/test")
ui("channel-delete", "DELETE", "/notifications/channels/3")
ui("channel-delete-missing", "DELETE", "/notifications/channels/3")

get("invitations", "/invitations")  # Deletes the expired one, so it is no read.
ui("invitation-create", "POST", "/invitations", {"role": "member", "note": "  Hi 😀 "})
ui("invitation-create-role", "POST", "/invitations", {"role": "owner"})
ui("invitation-create-note-long", "POST", "/invitations", {"role": "admin", "note": "😀" * 201})
ui("invitation-create-member", "POST", "/invitations", {"role": "member"}, who=MEMBER)
ui("invitation-delete", "DELETE", "/invitations/3")
ui("invitation-delete-missing", "DELETE", "/invitations/99")
invite = "/api/internal/auth/invitation"
reset = "/api/internal/auth/reset"
ui("invite-lookup", "POST", invite, {"secret": "recording-invite"}, who=None)
ui("invite-lookup-expired", "POST", invite, {"secret": "recording-invite-old"}, who=None)
ui("invite-lookup-unknown", "POST", invite, {"secret": "nope"}, who=None)
ui("invite-lookup-empty", "POST", invite, {}, who=None)
ui("invite-redeem-email-bad", "POST", invite + "/redeem", {"secret": "recording-invite", "email": "x", "password": "long enough 1"}, who=None)
ui("invite-redeem-password-short", "POST", invite + "/redeem", {"secret": "recording-invite", "email": "kim@local", "password": "short"}, who=None)
ui("invite-redeem-email-taken", "POST", invite + "/redeem", {"secret": "recording-invite", "email": "MEMBER@local", "password": "long enough 1"}, who=None)
ui("invite-redeem", "POST", invite + "/redeem", {"secret": "recording-invite", "email": "kim@local", "password": "long enough 1"}, who=None)
ui("invite-redeem-again", "POST", invite + "/redeem", {"secret": "recording-invite", "email": "kim2@local", "password": "long enough 1"}, who=None)
ui("reset-lookup", "POST", reset, {"secret": "recording-reset"}, who=None)
ui("reset-lookup-unknown", "POST", reset, {"secret": "nope"}, who=None)
ui("reset-redeem-short", "POST", reset + "/redeem", {"secret": "recording-reset", "password": "short"}, who=None)
ui("reset-redeem", "POST", reset + "/redeem", {"secret": "recording-reset", "password": "another one 2"}, who=None)
ui("reset-redeem-again", "POST", reset + "/redeem", {"secret": "recording-reset", "password": "another one 2"}, who=None)
get("reset-notice-after", "/auth/password-reset-notice", who=MEMBER)
ui("login-after-reset", "POST", login, {"email": "member@local", "password": "another one 2"}, who=None)
ui("password-change", "POST", "/auth/password", {"current_password": "another one 2", "new_password": "and a third 3"}, who=MEMBER)
ui("user-reset-create", "POST", "/users/4/password-reset")
ui("user-reset-self", "POST", "/users/1/password-reset")
ui("user-reset-missing", "POST", "/users/99/password-reset")
ui("user-reset-delete", "DELETE", "/users/4/password-reset")
ui("user-reset-delete-again", "DELETE", "/users/4/password-reset")
ui("user-delete-self", "DELETE", "/users/1")
ui("user-delete-member", "DELETE", "/users/4", who=MEMBER)
ui("user-delete", "DELETE", "/users/4")
ui("user-delete-missing", "DELETE", "/users/4")

ui("token-create", "POST", "/tokens", {"name": "mine", "scopes": ["telemetry:read"], "personal": True, "expires_in_days": 30})
ui("token-create-installation", "POST", "/tokens", {"name": "ci", "scopes": ["artifacts:write"]})
ui("token-create-no-name", "POST", "/tokens", {"name": " ", "scopes": ["telemetry:read"]})
ui("token-create-no-scope", "POST", "/tokens", {"name": "x", "scopes": []})
ui("token-create-scope-bad", "POST", "/tokens", {"name": "x", "scopes": ["root"]})
ui("token-create-expiry-bad", "POST", "/tokens", {"name": "x", "scopes": ["telemetry:read"], "expires_in_days": 8})
ui("token-create-member", "POST", "/tokens", {"name": "m", "scopes": ["telemetry:read", "issues:write"], "personal": True}, who=MEMBER)
ui("token-create-member-artifacts", "POST", "/tokens", {"name": "m", "scopes": ["artifacts:write"], "personal": True}, who=MEMBER)
ui("token-create-member-installation", "POST", "/tokens", {"name": "m", "scopes": ["telemetry:read"], "personal": False}, who=MEMBER)
bearer("token-first-use", "GET", "/api/agent", FRESH)
ui("token-delete-of-other", "DELETE", "/tokens/2", who=MEMBER)
ui("token-delete", "DELETE", "/tokens/4")
ui("token-delete-missing", "DELETE", "/tokens/4")

ui("retention-bad-days", "PUT", "/settings/data-retention", {"enabled": True, "retention_days": 31})
ui("retention-missing", "PUT", "/settings/data-retention", {"enabled": True})
ui("retention-text", "PUT", "/settings/data-retention", {"enabled": "false", "retention_days": "60"})
ui("retention-put-member", "PUT", "/settings/data-retention", {"enabled": False, "retention_days": 60}, who=MEMBER)
get("retention-after", "/settings/data-retention")

# --- sentry-cli ----------------------------------------------------------------------------------------------------

ORG = "/api/0/organizations/outpost"
DEBUG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


def multipart(parts):
    lines = b""
    for field, filename, content in parts:
        lines += (f'--recording\r\nContent-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
                  "Content-Type: application/octet-stream\r\n\r\n").encode() + content + b"\r\n"
    return lines + b"--recording--\r\n"


def bundle(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), content, zipfile.ZIP_DEFLATED)
    return b"SYSB\x01\x00\x00\x00" + out.getvalue()


def sha1(raw):
    return hashlib.sha1(raw).hexdigest()


def upload(name, parts):
    add(name, "POST", ORG + "/chunk-upload/",
        {"Authorization": f"Bearer {ARTIFACTS}", "Content-Type": "multipart/form-data; boundary=recording"}, multipart(parts))


def api(name, method, path, body=None, token=ARTIFACTS):
    bearer(name, method, path, token, body)


MANIFEST = {"org": "outpost", "release": "web@8", "files": {
    "files/_/_/chunk.js": {"type": "minified_source", "url": "~/chunk.js", "headers": {"Debug-Id": DEBUG_ID.upper(), "sourcemap": "chunk.js.map"}},
    "files/_/_/chunk.js.map": {"type": "source_map", "url": "~/chunk.js.map", "headers": {"debug-id": DEBUG_ID}},
    "files/_/_/no-id.js": {"type": "minified_source", "url": "~/no-id.js"}, "files/_/_/gone.js": {"type": "source_map", "headers": {"debug-id": "1" * 32}},
    "files/_/_/readme.txt": {"type": "source"}}}
BUNDLE = bundle({"manifest.json": json.dumps(MANIFEST).encode(), "files/_/_/no-id.js": b"1",
                 "files/_/_/chunk.js": (FIXTURES / "sourcemap/angular-chunk.js").read_bytes(),
                 "files/_/_/chunk.js.map": (FIXTURES / "sourcemap/angular-chunk.js.map").read_bytes()})
NO_MANIFEST = bundle({"x": b"1"})
HALF = len(BUNDLE) // 2
CHUNKS = [BUNDLE[:HALF], BUNDLE[HALF:]]
ASSEMBLE = {"checksum": sha1(BUNDLE), "chunks": [sha1(c) for c in CHUNKS], "projects": ["web", "nope"], "version": "web@8"}

api("chunk-capabilities", "GET", ORG + "/chunk-upload/")
api("chunk-capabilities-read-token", "GET", ORG + "/chunk-upload/", token=READ)
api("assemble-before-upload", "POST", ORG + "/artifactbundle/assemble/", ASSEMBLE)
upload("chunk-upload", [("file", sha1(CHUNKS[0]), CHUNKS[0]), ("file_gzip", sha1(CHUNKS[1]), gzip.compress(CHUNKS[1], mtime=0))])
upload("chunk-upload-checksum", [("file", "0" * 40, b"x")])
upload("chunk-upload-name", [("file", "x.js", b"x")])
upload("chunk-upload-no-parts", [])
api("chunk-upload-json", "POST", ORG + "/chunk-upload/", {})
api("assemble", "POST", ORG + "/artifactbundle/assemble/", ASSEMBLE)
api("assemble-again", "POST", "/api/0/projects/outpost/shop/artifactbundle/assemble/", {**ASSEMBLE, "projects": None})
api("assemble-no-chunks", "POST", ORG + "/artifactbundle/assemble/", {"checksum": sha1(b"")})
upload("chunk-upload-no-manifest", [("file", sha1(NO_MANIFEST), NO_MANIFEST), ("file", sha1(b"not a zip"), b"not a zip")])
api("assemble-no-manifest", "POST", ORG + "/artifactbundle/assemble/", {"checksum": sha1(NO_MANIFEST), "chunks": [sha1(NO_MANIFEST)]})
api("assemble-not-a-zip", "POST", ORG + "/artifactbundle/assemble/", {"checksum": sha1(b"not a zip"), "chunks": [sha1(b"not a zip")]})
api("assemble-checksum", "POST", ORG + "/artifactbundle/assemble/", {"checksum": "0" * 40, "chunks": [sha1(NO_MANIFEST)]})
api("release-create", "POST", ORG + "/releases/", {"version": "web@9", "projects": ["web"]})
api("release-create-no-version", "POST", ORG + "/releases/", {})
api("release-put", "PUT", ORG + "/releases/" + q("web@9") + "/", {"projects": ["web"]})
api("release-put-slash", "PUT", ORG + "/releases/a%2Fb/", {"projects": ["web"]})
get("release-artifacts", "/releases/release/artifacts?project=2&version=" + q("web@8"))

# --- Ingest --------------------------------------------------------------------------------------------------------

OLD = "2026-01-10T10:00:00Z"  # Older than 30 days, so Outpost stores the time of receipt.


def envelope(items, header=None):
    lines = [json.dumps(header or {}).encode()]
    for item, payload in items:
        raw = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode()
        lines += [json.dumps(item).encode(), raw]
    return b"\n".join(lines) + b"\n"


def ingest(name, raw, project=1, key=KEY, **headers):
    sent = {"Content-Type": "application/x-sentry-envelope", **headers}
    if key:
        sent["X-Sentry-Auth"] = f"Sentry sentry_version=7, sentry_key={key}, sentry_client=recording/1"
    add("ingest-" + name, "POST", f"/api/{project}/envelope/", sent, raw)


def event(name, **fields):
    return {"event_id": md5(name), "timestamp": OLD, "platform": "java", "environment": "production", "release": "shop@2.0.0", **fields}


def exception(kind, value, *frames):
    return {"values": [{"type": kind, "value": value, "stacktrace": {"frames": list(frames)}}]}


def one(name, key=KEY, project=1, **fields):
    ingest(name, envelope([({"type": "event"}, event(name, **fields))]), project, key)


APP = {"module": "dev.shop.OrderService", "function": "load", "in_app": True, "lineno": 5}
LIB = {"module": "org.lib.Thing", "function": "run", "in_app": False, "lineno": 9}

one("exception", exception=exception("IllegalStateException", "order 1 gone", LIB, APP), user={"id": 42, "email": "a@b.c"}, tags={"a": "b"})
one("same-issue", exception=exception("IllegalStateException", "order 2 gone", LIB, {**APP, "lineno": 50}), user={"email": "a@b.c"})
one("duplicate-of-exception", exception=exception("IllegalStateException", "order 1 gone", LIB, APP), event_id=md5("exception"))
one("no-in-app", exception=exception("IOException", "x", LIB))
one("no-frames", exception={"values": [{"type": "Bare", "value": "nothing"}]})
one("bare-array", exception=[{"type": "GoError", "value": "bad"}])
one("lambda", exception=exception("E", "x", {**APP, "module": "a.B$$Lambda$14/0x000001", "function": "lambda$run$3"}))
one("proxy", exception=exception("E", "x", {**APP, "module": "a.B$$SpringCGLIB$$0"}))
one("chunk-hash", exception=exception("TypeError", "x", {"filename": "https://x/chunk-D-6wp3BR.js", "function": "f", "in_app": True}))
one("custom-fingerprint", fingerprint=["mine", 1, 1.0, 1e7, 1e-5, True, None], message="custom")
one("default-fingerprint", fingerprint=["{{ default }}", "more"], exception=exception("E", "x", APP))
one("message", message="User 42 failed after 3.5s for 0xDEADBEEF and 550e8400-e29b-41d4-a716-446655440000")
one("message-masked-alike", message="User 7 failed after 9.1s for 0xCAFE and 650e8400-e29b-41d4-a716-446655440000")
one("message-digits", message="Zeichen ４２ a\u0301b7 é9 x_1 v2beta 1.2.3.4 😀5")
one("logentry", logentry={"message": "Hello %s", "params": ["Kim"]})
one("logentry-formatted", logentry={"formatted": "Hello Kim", "message": "Hello %s"})
one("empty-event")
one("transaction-culprit", message="x", transaction="GET /orders/{id}", level="fatal")
one("level-bad", message="level", level="loud")
one("environment-blank", message="env", environment=" ", release="")
one("long-title", message="é" * 600)
one("nul", message="a\u0000b", tags={"k\u0000": "v\u0000"})
one("numbers", message="numbers", extra={"big": 123456789012345678901234567890, "f": 1.10, "e": 1e21, "z": -0.0})
ingest("lone-surrogate", envelope([({"type": "event"}, b'{"event_id":"' + md5("lone").encode() + b'","message":"a\\ud800b"}')]))
ingest("duplicate-key", envelope([({"type": "event"}, b'{"event_id":"' + md5("dup").encode() + b'","message":"one","message":"two"}')]))
one("trace-context", message="traced", contexts={"trace": {"trace_id": "c" * 32, "span_id": "d" * 16}})
one("timestamp-number", message="time", timestamp=1768039200.123)
one("to-muted-and-dropping", fingerprint=["seed-3"], message="not the seed")
one("symbolicated", KEY_WEB, 2, platform="javascript", release="web@8",
    debug_meta={"images": [{"type": "sourcemap", "code_file": "https://web.example/chunk.js", "debug_id": DEBUG_ID}]},
    exception=exception("TypeError", "x is undefined", {"filename": "https://web.example/chunk.js", "function": "t", "lineno": 1, "colno": 500, "in_app": True},
                        {"abs_path": "https://web.example/chunk.js", "filename": "chunk.js", "function": "n", "lineno": 2, "colno": 40, "in_app": True}))
one("no-source-map", KEY_WEB, 2, platform="javascript",
    debug_meta={"images": [{"type": "sourcemap", "code_file": "https://web.example/other.js", "debug_id": "2" * 32}]},
    exception=exception("TypeError", "y", {"filename": "https://web.example/other.js", "function": "t", "lineno": 1, "colno": 5, "in_app": True}))

PLAIN = envelope([({"type": "event"}, event("plain", message="plain"))])
sized = json.dumps(event("sized", message="sized")).encode()
ingest("with-length", envelope([({"type": "event", "length": len(sized)}, sized)]))
ingest("length-too-long", envelope([({"type": "event", "length": len(sized) + 50}, sized)]))
ingest("gzip", gzip.compress(envelope([({"type": "event"}, event("gzip", message="gzip"))]), mtime=0), **{"Content-Encoding": "gzip"})
ingest("gzip-two-members", gzip.compress(b"{}\n", mtime=0) + gzip.compress(envelope([({"type": "event"}, event("members", message="members"))])[3:], mtime=0),
       **{"Content-Encoding": "gzip"})
ingest("gzip-broken", b"\x1f\x8bnope", **{"Content-Encoding": "gzip"})
ingest("encoding-unknown", PLAIN, **{"Content-Encoding": "br"})
ingest("attachment", envelope([({"type": "event"}, event("attached", message="attached")),
                               ({"type": "attachment", "filename": "a.txt", "content_type": "text/plain", "length": 5}, b"a\nb\xff!")], {"event_id": md5("attached")}))
ingest("unknown-item", envelope([({"type": "profile"}, {"a": 1}), ({"type": "session"}, {"a": 1})]))
ingest("client-report", envelope([({"type": "client_report"}, {"discarded_events": [{"reason": "sample_rate", "category": "error", "quantity": 3}]})]))
ingest("malformed-item", envelope([({"type": "event"}, b"{nope"), ({"type": "event"}, event("after-malformed", message="after"))]))
ingest("malformed-header", b"nope\n")
ingest("empty", b"")
ingest("header-only", b'{"event_id":"' + md5("header").encode() + b'"}\n')
ingest("no-key", PLAIN, key=None)
ingest("key-in-dsn", envelope([({"type": "event"}, event("dsn", message="dsn"))], {"dsn": f"https://{KEY}@errors.example.test/1"}), key=None)
ingest("key-disabled", PLAIN, key=KEY_OFF)
ingest("key-of-other-project", PLAIN, key=KEY_WEB)
ingest("project-missing", PLAIN, project=99)
add("ingest-form", "POST", f"/api/1/envelope/?sentry_key={KEY}", {"Content-Type": "application/x-www-form-urlencoded"}, envelope([({"type": "event"}, event("form", message="form"))]))
add("ingest-no-slash", "POST", f"/api/1/envelope?sentry_key={KEY}", {}, PLAIN)
add("ingest-store", "POST", f"/api/1/store/?sentry_key={KEY}", {}, "{}")
add("ingest-minidump", "POST", f"/api/1/minidump/?sentry_key={KEY}", {}, "{}")
add("ingest-security", "POST", f"/api/1/security/?sentry_key={KEY}", {}, "{}")
add("ingest-get", "GET", "/api/1/envelope/")
ORIGIN = {"Origin": "https://shop.example"}
add("cors-preflight", "OPTIONS", "/api/1/envelope/", {**ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-sentry-auth, content-type"})
add("cors-preflight-header-refused", "OPTIONS", "/api/1/envelope/", {**ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-other"})
add("cors-preflight-method-refused", "OPTIONS", "/api/1/envelope/", {**ORIGIN, "Access-Control-Request-Method": "PUT"})
add("cors-preflight-internal", "OPTIONS", "/api/internal/projects", {**ORIGIN, "Access-Control-Request-Method": "GET"})
add("cors-get-internal", "GET", "/api/internal/projects", {**ORIGIN, "Cookie": ADMIN})
ingest("cors-post", envelope([({"type": "event"}, event("cors", message="cors"))]), **ORIGIN)


def value(v, kind="string"):
    return {"value": v, "type": kind}


ingest("logs", envelope([({"type": "log", "item_count": 3, "content_type": "application/vnd.sentry.items.log+json"}, {"items": [
    {"timestamp": 1768039200.5, "trace_id": "e" * 32, "span_id": "f" * 16, "level": "info", "severity_number": 9, "body": "one",
     "attributes": {"sentry.environment": value("staging"), "sentry.release": value("shop@2.0.0"), "n": value(5, "integer"), "f": value(1.50, "double"), "b": value(True, "boolean")}},
    {"timestamp": 1768039200, "level": "warning", "body": "two", "attributes": {"list": value([1, 2], "array"), "plain": "text"}},
    {"timestamp": 1768039200, "level": "nope", "attributes": {}}]})]))
CHILD = {"trace_id": "9" * 32, "span_id": "2" * 16, "parent_span_id": "1" * 16, "op": "db.sql.query", "description": "SELECT 1", "start_timestamp": 1768039200.02,
         "timestamp": 1768039200.095, "status": "ok", "data": {"db.system": "postgresql"}}
ingest("transaction", envelope([({"type": "transaction"}, {"event_id": md5("txn"), "type": "transaction", "transaction": "GET /pay/{id}", "platform": "java",
    "environment": "production", "release": "shop@2.0.0", "start_timestamp": 1768039200.0, "timestamp": 1768039200.12,
    "contexts": {"trace": {"trace_id": "9" * 32, "span_id": "1" * 16, "op": "http.server", "status": "ok"}}, "spans": [CHILD, {"span_id": "3"}]})]))
ingest("transaction-without-trace", envelope([({"type": "transaction"}, {"type": "transaction", "transaction": "x"})]))
STREAMED = {"trace_id": "8" * 32, "span_id": "4" * 16, "name": "/products/:id", "start_timestamp": 1768039200.0, "end_timestamp": 1768039200.12, "status": "ok", "is_segment": True,
            "attributes": {"sentry.op": value("pageload"), "sentry.environment": value("production"), "sentry.release": value("web@8"), "sentry.segment.id": value("4" * 16)}}
ingest("streamed-spans", envelope([({"type": "span", "item_count": 2, "content_type": "application/vnd.sentry.items.span.v2+json"}, {"version": 2, "items": [
    {**STREAMED, "span_id": "5" * 16, "parent_span_id": "4" * 16, "name": "GET api", "is_segment": False}, STREAMED]})]), 2, KEY_WEB)


def otlp(name, signal, raw, key=KEY, project=1, kind="application/x-protobuf", **headers):
    sent = {"Content-Type": kind, **headers}
    if key:
        sent["Authorization"] = f"Bearer {key}"
    add("otlp-" + name, "POST", f"/api/{project}/integration/otlp/v1/{signal}", sent, raw)


RESOURCE = {"attributes": [{"key": "service.name", "value": {"stringValue": "pay"}}, {"key": "deployment.environment.name", "value": {"stringValue": "production"}},
                           {"key": "service.version", "value": {"stringValue": "pay@1"}}]}
for name in ("python-sdk-1.45.3-logs.binpb", "python-sdk-1.46.1-traces.binpb"):
    otlp(name.split(".")[0] + "-" + name[-11:-6].strip("-."), "traces" if "traces" in name else "logs", (FIXTURES / "otlp" / name).read_bytes())
for name in ("collector-contrib-0.140.1-otlphttp-logs.binpb.gz", "collector-contrib-0.167.0-otlphttp-traces.binpb.gz"):
    otlp("collector-" + ("traces" if "traces" in name else "logs"), "traces" if "traces" in name else "logs", (FIXTURES / "otlp" / name).read_bytes(), **{"Content-Encoding": "gzip"})
otlp("json-logs", "logs", json.dumps({"resourceLogs": [{"resource": RESOURCE, "scopeLogs": [{"scope": {"name": "lib"}, "logRecords": [
    {"timeUnixNano": "1768039200123456789", "severityNumber": 17, "severityText": "ERROR", "body": {"stringValue": "otlp json"}, "traceId": "7" * 32, "spanId": "6" * 16,
     "attributes": [{"key": "n", "value": {"intValue": "12"}}, {"key": "d", "value": {"doubleValue": 1.5}}, {"key": "l", "value": {"arrayValue": {"values": [{"stringValue": "a"}]}}}]}]}]}]}),
     kind="application/json")
otlp("json-traces", "traces", json.dumps({"resourceSpans": [{"resource": RESOURCE, "scopeSpans": [{"spans": [
    {"traceId": "7" * 32, "spanId": "6" * 16, "name": "GET /pay", "kind": 2, "startTimeUnixNano": "1768039200000000000", "endTimeUnixNano": 1768039200250000000, "status": {"code": 2, "message": "boom"}},
    {"traceId": "7" * 32, "spanId": "7" * 16, "parentSpanId": "6" * 16, "name": "SELECT", "kind": "SPAN_KIND_CLIENT", "startTimeUnixNano": "1768039200010000000", "endTimeUnixNano": "1768039200020000000"}]}]}]}),
     kind="application/json")
otlp("json-empty", "logs", "{}", kind="application/json; charset=utf-8")
otlp("json-malformed", "logs", "{", kind="application/json")
otlp("protobuf-malformed", "logs", b"\xff\xff\xff")
otlp("empty", "traces", b"")
otlp("no-key", "logs", b"", key=None)
otlp("no-key-json", "logs", "{}", key=None, kind="application/json")
otlp("content-type", "logs", "x", kind="text/plain")
otlp("gzip-broken", "logs", b"nope", **{"Content-Encoding": "gzip"})

# --- What ingest left behind ---------------------------------------------------------------------------------------

get("after-issues", "/issues?project=1&sort=first_seen")
get("after-issues-web", "/issues?project=2&environment=production")
get("after-event", f"/events/{uuid.UUID(md5('exception'))}")
get("after-event-symbolicated", f"/events/{uuid.UUID(md5('symbolicated'))}")
get("after-logs", "/logs?project=1&release=" + q("shop@2.0.0"))
get("after-trace", "/traces/" + "9" * 32)
get("after-trace-streamed", "/traces/" + "8" * 32)
get("after-releases", "/releases?project=1")
get("after-environments", "/projects/environments")
bearer("after-tui-issues", "GET", "/api/tui/issues?project=1", TUI)
bearer("after-agent-issue", "POST", "/api/agent/tools/list_issues", READ, {"project_slugs": ["shop"], "sort": "first_seen", "limit": 5})
ui("project-delete", "DELETE", "/projects/4")
ingest("deleted-project", PLAIN, project=4, key=KEY_DOOMED)
ui("project-delete-missing", "DELETE", "/projects/4")

if __name__ == "__main__":
    names = [r["name"].split("-", 1)[1] for r in requests]
    twice = {n for n in names if names.count(n) > 1}
    assert not twice, f"names used twice: {sorted(twice)}"
    # The reads before FIRST_WRITE do not depend on each other. The writes and what follows need their order.
    shard = int(sys.argv[1]) if len(sys.argv) > 1 else None
    for index, request in enumerate(requests):
        if shard is None or shard == (index % 2 if index < FIRST_WRITE else 2):
            print(json.dumps(request, ensure_ascii=False))
