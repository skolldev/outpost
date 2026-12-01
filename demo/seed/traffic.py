"""Turns "a customer did something at time t" into correlated telemetry.

A request becomes a Trace: a browser transaction calling commerce-api, which calls
payments-service, which queues Celery tasks, each with its own spans and logs under one
trace id. A failure is that same request with an Issue planted in it, so every Event
sits on a real span of a real trace with the logs that led up to it.

`emit_window(t0, t1)` is the only entry point: the backfill calls it for each slice of
the past 30 days, and live mode calls it for the seconds that just elapsed.
"""

import math
import uuid
from functools import partial

import sourcemaps
import world
from issues import values
from world import (API, API_HOST, CARRIERS, CATEGORIES, CURRENCIES, DAY, DEVICES, HOUR, JOBS, PAY, PAY_METHODS, PROD,
                   R, RC_RELEASE, SEARCHES, SLUGS, STAGING, STORY, WAREHOUSES, WEB, anon_of, api_host, lognormal,
                   office_hours, order_id, pick, pod, poisson, release_at, shopper, shoppers, site, sku)

OUT = None
ISSUES = {}

SDK = {
    WEB: {"name": "sentry.javascript.angular", "version": "10.27.0"},
    API: {"name": "sentry.java.spring-boot.jakarta", "version": "8.26.0"},
    PAY: {"name": "sentry.java.spring-boot.jakarta", "version": "8.26.0"},
    JOBS: {"name": "sentry.python.django", "version": "2.46.0"},
}
PLATFORM = {WEB: "javascript", API: "java", PAY: "java", JOBS: "python"}
SEVERITY = {"trace": 1, "debug": 5, "info": 9, "warn": 13, "warning": 13, "error": 17, "fatal": 21}
SERVER_CONTEXT = {
    API: {"runtime": {"name": "OpenJDK Runtime Environment", "version": "21.0.5"}, "os": {"name": "Linux", "version": "6.8.0-1021-aws"}},
    PAY: {"runtime": {"name": "OpenJDK Runtime Environment", "version": "21.0.5"}, "os": {"name": "Linux", "version": "6.8.0-1021-aws"}},
    JOBS: {"runtime": {"name": "CPython", "version": "3.12.7"}, "os": {"name": "Linux", "version": "6.8.0-1021-aws"}},
}
NO_ERROR = None


def trace_id():
    return f"{R.getrandbits(128):032x}"


def span_id():
    return f"{R.getrandbits(64):016x}"


def version_of(release):
    return tuple(int(part) for part in release.split("@")[1].split("-")[0].split("."))


def load(project, t):
    """Everything is a little slower under load, and much slower during an incident."""
    factor = 1 + 0.32 * min(shoppers(t), 2.6) ** 1.3
    if project is API and t in STORY.db_pool:
        factor *= 7
    if project is API and t in STORY.redis_failover:
        factor *= 3
    if project is PAY and t in STORY.psp_outage:
        factor *= 2.5
    return factor


class Trace:
    def __init__(self, env, t, user=None, device=None, fail=(), sampled=True):
        self.id = trace_id()
        self.sampled = sampled  # as with a real SDK: Events always arrive, traces only when sampled
        self.env = env
        self.user = user
        self.device = device
        self.start = t
        self.fail = {issue.project: issue for issue in fail}
        self.child_error = NO_ERROR
        self.order = order_id()
        self.primary = fail[0] if fail else None


class Tx:
    """One transaction under construction: a root span, children, and its logs."""

    def __init__(self, trace, project, name, op, start, parent=None, request=None, route_tag=None):
        self.trace = trace
        self.project = project
        self.name = name
        self.op = op
        self.start = start
        self.span_id = span_id()
        self.parent_id = parent["span_id"] if parent else None
        self.spans = []
        self.status = "ok"
        self.request = request
        self.tags = {}
        self.measurements = None
        forced = trace.primary.release if trace.primary is not None and trace.primary.project is project else None
        self.release = forced or release_at(project, trace.env, start)
        self.server = None if project is WEB else pod(project, self.release)
        self.factor = load(project, start)

    @property
    def planted(self):
        return self.trace.fail.get(self.project)

    def fail_at(self, stage):
        issue = self.planted
        return issue is not None and issue.stage == stage

    def open(self, op, description, start, data=None, parent=None):
        span = {
            "span_id": span_id(), "trace_id": self.trace.id, "parent_span_id": parent or self.span_id,
            "op": op, "description": description, "start_timestamp": start, "timestamp": start, "status": "ok",
            "origin": "auto", "data": data or {},
        }
        self.spans.append(span)
        return span

    def close(self, span, end, status="ok"):
        span["timestamp"] = end
        span["status"] = status
        return end

    def span(self, op, description, start, ms, data=None, status="ok", parent=None):
        return self.close(self.open(op, description, start, data, parent), start + ms / 1000, status)

    def db(self, sql, t, median, sigma=0.5):
        return self.span("db.query", sql, t, lognormal(median, sigma) * self.factor,
                         {"db.system": "postgresql", "db.name": self.project.slug.split("-")[0]})

    def cache(self, operation, key, t, hit=True):
        return self.span(f"cache.{operation}", f"{operation.upper()} {key}", t, lognormal(0.9, 0.5) * self.factor,
                         {"cache.key": key, "cache.hit": hit, "network.peer.address": "redis-master.data.svc:6379"})

    def http(self, method, url, t, median, sigma=0.45, status_code=200):
        return self.span("http.client", f"{method} {url}", t, lognormal(median, sigma) * self.factor,
                         {"http.request.method": method, "url": url, "http.response.status_code": status_code})

    def call(self, method, url, t, handler):
        """An instrumented call into another Project; the child's trace is nested under this span."""
        span = self.open("http.client", f"{method} {url}", t, {"http.request.method": method, "url": url})
        self.trace.child_error = NO_ERROR
        end = handler(span, t + lognormal(3, 0.3) / 1000) + lognormal(3, 0.3) / 1000
        error = self.trace.child_error
        span["data"]["http.response.status_code"] = error[0] if error else 200
        self.close(span, end, error[1] if error else "ok")
        return end, error

    def log(self, level, body, t, always=False, **attributes):
        sampled = self.trace.sampled
        if not sampled and not always:
            return
        attributes.setdefault("logger.name", self.logger())
        emit_log(self.project, self.trace.env, self.release, t, level, body, attributes,
                 self.trace.id if sampled else None, self.span_id if sampled else None, self.server, self.trace.user)

    def logger(self):
        return {WEB: "storefront", API: "com.larkspur.commerce", PAY: "com.larkspur.payments",
                JOBS: "fulfillment.tasks"}[self.project]

    def finish(self, t, status=None):
        issue = self.planted
        failing_span = None
        if issue is not None:
            del self.trace.fail[self.project]
            if issue.stall:
                op, description, ms, span_status = issue.stall
                failing_span = self.open(op, description, t, {})
                t = self.close(failing_span, t + ms * R.uniform(0.985, 1.02) / 1000, span_status)
            elif self.spans:
                failing_span = self.spans[-1]
                if self.project is not WEB:
                    failing_span["status"] = issue.span_status
            if self.project is not WEB:
                self.status = issue.span_status
            if issue.http_status:
                self.trace.child_error = (issue.http_status, issue.span_status)
            t += lognormal(2.2, 0.4) / 1000
            raise_issue(issue, self, failing_span, t)
        elif status:
            self.status = status
        end = t + lognormal(1.5, 0.4) / 1000
        if self.trace.sampled:
            OUT.transaction(self.project, self.payload(end))
        return end

    def payload(self, end):
        trace_context = {"trace_id": self.trace.id, "span_id": self.span_id, "op": self.op, "status": self.status,
                         "origin": "auto"}
        if self.parent_id:
            trace_context["parent_span_id"] = self.parent_id
        payload = {
            "type": "transaction", "event_id": uuid.UUID(int=R.getrandbits(128)).hex, "transaction": self.name,
            "transaction_info": {"source": "route"}, "platform": PLATFORM[self.project], "environment": self.trace.env,
            "release": self.release, "start_timestamp": self.start, "timestamp": end,
            "contexts": {"trace": trace_context, **context_of(self)}, "spans": self.spans,
            "sdk": SDK[self.project], "tags": {"http.status_code": "200"} | self.tags,
        }
        if self.server:
            payload["server_name"] = self.server
        if self.measurements:
            payload["measurements"] = self.measurements
        if self.request:
            payload["request"] = self.request
        if self.trace.user is not None:
            payload["user"] = user_payload(self.trace.user)
        return payload


def context_of(tx):
    if tx.project is WEB and tx.trace.device is not None:
        d = tx.trace.device
        return {"browser": {"name": d.browser, "version": d.browser_version}, "os": {"name": d.os, "version": d.os_version},
                "device": {"family": d.family}}
    return dict(SERVER_CONTEXT.get(tx.project, {}))


def user_payload(user):
    if not user.id:
        return {"ip_address": user.ip, "geo": {"country_code": user.country}}
    return {"id": user.id, "email": user.email, "username": user.username, "ip_address": user.ip,
            "geo": {"country_code": user.country}}


# --- Events ------------------------------------------------------------------


def web_frames(frames, release):
    url = f"{world.SITE}/{sourcemaps.bundle_file(release)}"
    return [{"filename": url, "abs_path": url, "function": f.mangled, "lineno": 1, "colno": f.colno, "in_app": f.in_app}
            for f in frames]


def materialize(exception, release):
    if "_js" not in exception:
        return exception
    done = {k: v for k, v in exception.items() if k != "_js"}
    done["stacktrace"] = {"frames": web_frames(exception["_js"], release)}
    return done


def breadcrumbs_of(tx, x, t):
    trace = tx.trace
    if tx.project is WEB:
        path = R.choice(("/", f"/category/{R.choice(CATEGORIES)}", f"/products/{x.slug}"))
        return [
            {"type": "navigation", "category": "navigation", "timestamp": t - R.uniform(40, 120), "data": {"from": "/", "to": path}},
            {"type": "http", "category": "xhr", "timestamp": t - R.uniform(20, 39),
             "data": {"method": "GET", "url": f"{api_host(trace.env)}/api/v2/cart", "status_code": 200}},
            {"type": "default", "category": "ui.click", "timestamp": t - R.uniform(5, 19), "message": "button.btn-primary[data-test=\"add-to-cart\"]"},
            {"type": "navigation", "category": "navigation", "timestamp": t - R.uniform(2, 5), "data": {"from": path, "to": tx.name}},
            {"type": "default", "category": "ui.click", "timestamp": t - R.uniform(0.3, 2), "message": "lsp-payment-step button[type=\"submit\"]"},
            {"type": "default", "category": "console", "level": "warning", "timestamp": t - 0.2, "message": "Slow network is detected, fallback font will be used"},
        ]
    if tx.project is JOBS:
        return [
            {"category": "celery", "type": "default", "timestamp": t - R.uniform(1, 4), "message": f"Task {tx.name} received"},
            {"category": "query", "type": "default", "timestamp": t - R.uniform(0.3, 1), "message": "SELECT shipment.* FROM shipment WHERE id = %s"},
            {"category": "fulfillment.tasks", "type": "default", "level": "info", "timestamp": t - 0.1, "message": f"Processing shipment {x.shipment}"},
        ]
    return [
        {"category": "auth", "type": "default", "timestamp": t - 0.4, "message": "Authenticated request"},
        {"category": "db.query", "type": "default", "timestamp": t - 0.25, "message": "SELECT c.id, c.status FROM cart c WHERE c.id = ?"},
        {"category": tx.logger(), "type": "default", "level": "info", "timestamp": t - 0.1, "message": f"Handling {tx.name}"},
    ]


def raise_issue(issue, tx, failing_span, t):
    trace = tx.trace
    x = values(tx)
    rendered = issue.render(x)
    span = failing_span["span_id"] if failing_span else tx.span_id
    parent = failing_span["parent_span_id"] if failing_span else tx.parent_id
    context = context_of(tx)
    if trace.sampled:
        context["trace"] = {"trace_id": trace.id, "span_id": span, "op": tx.op}
        if parent:
            context["trace"]["parent_span_id"] = parent
    event = {
        "event_id": uuid.UUID(int=R.getrandbits(128)).hex, "timestamp": t, "platform": PLATFORM[tx.project],
        "level": issue.level, "logger": tx.logger(), "environment": trace.env, "release": tx.release,
        "transaction": tx.name, "sdk": SDK[tx.project], "contexts": context, "breadcrumbs": {"values": breadcrumbs_of(tx, x, t)},
        "tags": {"handled": "no", "region": "eu-central-1"},
    }
    if tx.server:
        event["server_name"] = tx.server
    if trace.user is not None:
        event["user"] = user_payload(trace.user)
        event["tags"]["locale"] = trace.user.locale
    if tx.request:
        event["request"] = tx.request
    if tx.project is WEB and trace.device is not None:
        event["tags"]["browser"] = f"{trace.device.browser} {trace.device.browser_version.split('.')[0]}"
        event["tags"]["os"] = trace.device.os
    if isinstance(rendered, str):
        event["logentry"] = {"formatted": rendered}
    else:
        chain = [materialize(link, tx.release) for link in rendered]
        event["exception"] = {"values": chain}
        event["tags"]["handled"] = "yes" if chain[-1].get("mechanism", {}).get("handled") else "no"
        event["tags"]["mechanism"] = chain[-1].get("mechanism", {}).get("type", "generic")
        if tx.project is WEB:
            url = f"{world.SITE}/{sourcemaps.bundle_file(tx.release)}"
            event["debug_meta"] = {"images": [{"type": "sourcemap", "code_file": url, "debug_id": sourcemaps.debug_id(tx.release)}]}
    if issue.tags:
        event["tags"].update(issue.tags(x))
    if issue.extra:
        event["extra"] = issue.extra(x)
    if issue.fingerprint:
        event["fingerprint"] = issue.fingerprint
    if issue.log:
        tx.log("fatal" if issue.level == "fatal" else "warn" if issue.level in ("warning", "info") else "error",
               issue.log(x), t - 0.001, always=True, **{"exception.type": rendered[-1]["type"] if not isinstance(rendered, str) else "Error"})
    attachment = issue.attachment(x) if issue.attachment and R.random() < 0.3 else None
    issue.example_event = issue.example_event or event["event_id"]
    OUT.event(tx.project, event, attachment)


# --- commerce-api ------------------------------------------------------------


def server_request(trace, method, path, query=""):
    host = api_host(trace.env)
    agent = trace.device.agent if trace.device else "okhttp/4.12.0"
    request = {"method": method, "url": host + path,
               "headers": {"User-Agent": agent, "Accept": "application/json", "X-Forwarded-Proto": "https"}}
    if query:
        request["query_string"] = query
    return request


def api_product(trace, parent, t, slug):
    tx = Tx(trace, API, "GET /api/v2/products/{slug}", "http.server", t, parent,
            server_request(trace, "GET", f"/api/v2/products/{slug}"))
    t += lognormal(1.2) * tx.factor / 1000
    if tx.fail_at("cache"):
        return tx.finish(t)
    hit = R.random() < 0.86
    t = tx.cache("get", f"catalog::product:{slug}", t, hit)
    if not hit:
        t = tx.db("SELECT p.id, p.slug, p.title, p.description, p.brand_id FROM product p WHERE p.slug = ?", t, 4)
        t = tx.db("SELECT v.id, v.sku, v.price_minor, v.currency FROM product_variant v WHERE v.product_id = ?", t, 3)
        t = tx.db("SELECT s.sku, sum(s.on_hand - s.reserved) FROM stock_level s WHERE s.sku = ANY(?) GROUP BY s.sku", t, 7)
        t = tx.cache("put", f"catalog::product:{slug}", t, False)
    return tx.finish(t + lognormal(1.8) / 1000)


def api_category(trace, parent, t, slug):
    tx = Tx(trace, API, "GET /api/v2/categories/{slug}/products", "http.server", t, parent,
            server_request(trace, "GET", f"/api/v2/categories/{slug}/products", "page=1&size=24&sort=popularity"))
    t += lognormal(1.2) * tx.factor / 1000
    hit = R.random() < 0.62
    t = tx.cache("get", f"catalog::category:{slug}:1", t, hit)
    if not hit:
        t = tx.db("SELECT p.id, p.slug, p.title, min(v.price_minor) FROM product p JOIN product_variant v ON v.product_id = p.id "
                  "JOIN product_category c ON c.product_id = p.id WHERE c.category_slug = ? GROUP BY p.id ORDER BY p.popularity DESC LIMIT 24", t, 26, 0.6)
        t = tx.db("SELECT count(*) FROM product_category WHERE category_slug = ?", t, 5)
        t = tx.cache("put", f"catalog::category:{slug}:1", t, False)
    return tx.finish(t + lognormal(3) / 1000)


def api_search(trace, parent, t, term):
    tx = Tx(trace, API, "GET /api/v2/search", "http.server", t, parent,
            server_request(trace, "GET", "/api/v2/search", f"q={term.replace(' ', '+')}&page=1"))
    t += lognormal(1.2) * tx.factor / 1000
    # The ranking change in 2.40.0 is still live: this is the regression on the Performance page.
    slow = version_of(tx.release) >= (2, 40, 0)
    if tx.fail_at("query"):
        return tx.finish(t)
    t = tx.db("SELECT p.id, p.slug, ts_rank(p.search_vector, q) AS rank FROM product p, plainto_tsquery('simple', ?) q "
              "WHERE p.search_vector @@ q ORDER BY rank DESC LIMIT 48", t, 205 if slow else 74, 0.65 if slow else 0.5)
    t = tx.db("SELECT v.product_id, min(v.price_minor) FROM product_variant v WHERE v.product_id = ANY(?) GROUP BY v.product_id", t, 9)
    tx.log("info", f"Search '{term}' returned {R.randint(0, 48)} hits", t, **{"search.term": term})
    return tx.finish(t + lognormal(2) / 1000)


def api_cart(trace, parent, t):
    tx = Tx(trace, API, "GET /api/v2/cart", "http.server", t, parent, server_request(trace, "GET", "/api/v2/cart"))
    t += lognormal(1.2) * tx.factor / 1000
    t = tx.db("SELECT c.id, c.status, c.currency FROM cart c WHERE c.owner_id = ? AND c.status = 'OPEN'", t, 3)
    t = tx.db("SELECT i.sku, i.quantity, v.price_minor FROM cart_item i JOIN product_variant v ON v.sku = i.sku WHERE i.cart_id = ?", t, 6)
    if R.random() < 0.7 or tx.fail_at("quote"):
        url = f"https://api.{R.choice(CARRIERS)}.example/v3/quotes"
        if tx.fail_at("quote"):
            t = tx.http("POST", url, t, 90, status_code=429)
            tx.spans[-1]["status"] = "resource_exhausted"
            return tx.finish(t)
        t = tx.http("POST", url, t, 310 if t in STORY.carrier_degraded else 120, 0.5)
    return tx.finish(t + lognormal(2) / 1000)


def api_add_item(trace, parent, t):
    tx = Tx(trace, API, "POST /api/v2/cart/items", "http.server", t, parent, server_request(trace, "POST", "/api/v2/cart/items"))
    item = sku()
    t += lognormal(1.2) * tx.factor / 1000
    t = tx.db("SELECT c.id, c.status FROM cart c WHERE c.owner_id = ? AND c.status = 'OPEN' FOR UPDATE", t, 3)
    t = tx.db("SELECT v.price_minor, s.on_hand - s.reserved FROM product_variant v JOIN stock_level s ON s.sku = v.sku WHERE v.sku = ?", t, 4)
    t = tx.db("INSERT INTO cart_item (cart_id, sku, quantity) VALUES (?, ?, ?)", t, 4)
    if tx.fail_at("persist"):
        return tx.finish(t)
    t = tx.cache("remove", "cart::summary", t)
    tx.log("info", f"Added {item} to cart", t, sku=item)
    return tx.finish(t + lognormal(1.5) / 1000)


def api_orders(trace, parent, t):
    tx = Tx(trace, API, "GET /api/v2/orders", "http.server", t, parent,
            server_request(trace, "GET", "/api/v2/orders", "page=1&size=20"))
    t += lognormal(1.2) * tx.factor / 1000
    if tx.fail_at("auth"):
        return tx.finish(t)
    t = tx.db("SELECT o.id, o.reference, o.status, o.total_minor, o.placed_at FROM orders o WHERE o.customer_id = ? ORDER BY o.placed_at DESC LIMIT 20", t, 7)
    # Classic lazy loading: one extra query per order. Open any trace of this route to see the staircase.
    for _ in range(R.randint(6, 20)):
        t = tx.db("SELECT l.sku, l.quantity, l.unit_price_minor FROM order_line l WHERE l.order_id = ?", t, 3.4, 0.35)
    return tx.finish(t + lognormal(3) / 1000)


def api_checkout(trace, parent, t):
    tx = Tx(trace, API, "POST /api/v2/checkout/submit", "http.server", t, parent,
            server_request(trace, "POST", "/api/v2/checkout/submit"))
    method = pick(PAY_METHODS)
    tx.tags["payment.method"] = method
    t += lognormal(2) * tx.factor / 1000
    if tx.fail_at("validate") and tx.planted.key == "hikari_exhausted":
        return tx.finish(t)
    t = tx.db("SELECT c.id, c.status, c.currency FROM cart c WHERE c.id = ? FOR UPDATE", t, 3)
    t = tx.db("SELECT i.sku, i.quantity, v.price_minor FROM cart_item i JOIN product_variant v ON v.sku = i.sku WHERE i.cart_id = ?", t, 6)
    t = tx.span("function", "PricingEngine.price", t, lognormal(6))
    if tx.fail_at("validate"):
        return tx.finish(t)
    t = tx.db("UPDATE stock_reservation SET quantity = quantity + ?, version = version + 1 WHERE sku = ? AND warehouse = ? AND version = ?", t, 8, 0.6)
    if tx.fail_at("reserve"):
        return tx.finish(t)
    tx.log("info", f"Reserved stock for order {trace.order}", t, **{"order.id": trace.order})
    t, error = tx.call("POST", "http://payments-service.payments.svc:8080/v1/charges", t,
                       partial(pay_charge, trace, t, method))
    if error:
        if tx.fail_at("charge"):
            return tx.finish(t)
        tx.log("warn", f"Payment declined for order {trace.order}", t, **{"order.id": trace.order, "payment.method": method})
        trace.child_error = NO_ERROR
        return tx.finish(t + lognormal(3) / 1000, "failed_precondition")
    t = tx.db("INSERT INTO orders (reference, customer_id, status, total_minor, placed_at) VALUES (?, ?, 'PAID', ?, now())", t, 5)
    t = tx.db("INSERT INTO order_line (order_id, sku, quantity, unit_price_minor) VALUES (?, ?, ?, ?)", t, 4)
    publish = tx.open("queue.publish", "fulfillment.tasks.allocate_order", t, {"messaging.system": "redis", "messaging.destination.name": "fulfillment"})
    t = tx.close(publish, t + lognormal(1.4) / 1000)
    tx.log("info", f"Order {trace.order} placed", t, **{"order.id": trace.order, "payment.method": method})
    end = tx.finish(t + lognormal(2) / 1000)
    job_allocate(trace, publish, end + R.uniform(0.05, 1.5))
    return end


def pay_charge(trace, t, method, parent, start):
    tx = Tx(trace, PAY, "POST /v1/charges", "http.server", start, parent,
            {"method": "POST", "url": "http://payments-service.payments.svc:8080/v1/charges",
             "headers": {"User-Agent": "Java/21.0.5", "Idempotency-Key": f"{R.getrandbits(48):012x}"}})
    tx.tags["payment.method"] = method
    t = start + lognormal(1.5) * tx.factor / 1000
    t = tx.db("INSERT INTO idempotency_key (key, request_hash) VALUES (?, ?) ON CONFLICT DO NOTHING", t, 3)
    if tx.fail_at("psp") and not tx.planted.stall:
        if tx.planted.key == "zero_decimal_rounding":
            return tx.finish(t)
        t = tx.http("POST", "https://api.stripe.com/v1/payment_intents", t, 420, 0.4, 402 if tx.planted.key == "psp_declined" else 409)
        return tx.finish(t)
    if tx.fail_at("psp"):
        return tx.finish(t)
    t = tx.http("POST", "https://api.stripe.com/v1/payment_intents", t, 390, 0.4)
    t = tx.db("UPDATE charge SET status = 'SUCCEEDED', psp_reference = ? WHERE id = ?", t, 3)
    tx.log("info", f"Charge captured for order {trace.order}", t, **{"order.id": trace.order, "psp": "stripe"})
    return tx.finish(t + lognormal(1.5) / 1000)


def pay_webhook(trace, t):
    tx = Tx(trace, PAY, "POST /v1/webhooks/stripe", "http.server", t, None,
            {"method": "POST", "url": "https://pay.larkspur.example/v1/webhooks/stripe", "headers": {"User-Agent": "Stripe/1.0 (+https://stripe.com/docs/webhooks)"}})
    t += lognormal(1.3) * tx.factor / 1000
    if tx.fail_at("verify"):
        return tx.finish(t)
    t = tx.db("UPDATE charge SET status = ?, settled_at = now() WHERE psp_reference = ?", t, 3)
    tx.log("info", "Processed Stripe webhook payment_intent.succeeded", t, **{"psp": "stripe"})
    return tx.finish(t + lognormal(1.5) / 1000)


def carrier_webhook(trace, t):
    tx = Tx(trace, API, "POST /api/v2/webhooks/carrier", "http.server", t, None,
            {"method": "POST", "url": f"{API_HOST}/api/v2/webhooks/carrier", "headers": {"User-Agent": "carrier-events/2.1"}})
    t += lognormal(1.3) * tx.factor / 1000
    if tx.fail_at("parse"):
        return tx.finish(t)
    t = tx.db("UPDATE shipment SET status = ?, status_at = ? WHERE tracking_number = ?", t, 4)
    tx.log("info", f"Carrier update for shipment {R.randint(220000, 389999)}", t, carrier=R.choice(CARRIERS))
    return tx.finish(t + lognormal(1.5) / 1000)


def api_job(trace, t):
    tx = Tx(trace, API, "OrderExportJob.run", "task", t)
    t = tx.db("SELECT o.* FROM orders o WHERE o.placed_at >= ?", t, 2400, 0.3)
    return tx.finish(t + lognormal(800) / 1000)


# --- fulfillment-worker ------------------------------------------------------

TASK_OP = "queue.task.celery"


def job_allocate(trace, parent, t):
    tx = Tx(trace, JOBS, "fulfillment.tasks.allocation.allocate_order", TASK_OP, t, parent)
    warehouse = R.choice(WAREHOUSES)
    t += lognormal(4) / 1000
    t = tx.db("SELECT id, reference, warehouse_id FROM orders WHERE id = %s", t, 2)
    for _ in range(R.randint(1, 3)):
        t = tx.db("SELECT id, on_hand, reserved FROM stock_level WHERE sku = %s AND warehouse_id = %s FOR UPDATE", t, 3)
        t = tx.db("UPDATE stock_level SET reserved = %s WHERE id = %s", t, 2)
    tx.log("info", f"Allocated order {trace.order} to {warehouse}", t, **{"order.id": trace.order, "warehouse": warehouse})
    end = tx.finish(t + lognormal(2) / 1000)
    if R.random() < 0.7:
        job_label(trace, tx.spans[-1] if tx.spans else None, end + R.uniform(0.2, 3))
    return end


def job_label(trace, parent, t):
    tx = Tx(trace, JOBS, "fulfillment.tasks.labels.generate_shipping_label", TASK_OP, t, parent)
    carrier = R.choice(CARRIERS)
    tx.tags["carrier"] = carrier
    t += lognormal(3) / 1000
    t = tx.db("SELECT s.id, s.carrier, o.reference FROM shipment s JOIN orders o ON o.id = s.order_id WHERE s.id = %s", t, 3)
    if tx.fail_at("carrier"):
        if not tx.planted.stall:
            t = tx.http("POST", f"https://api.{carrier}.example/v2/labels", t, 140, status_code=429)
        return tx.finish(t)
    t = tx.http("POST", f"https://api.{carrier}.example/v2/labels", t, 1900 if t in STORY.carrier_degraded else 480, 0.5)
    if tx.planted is None:
        t = tx.db("UPDATE shipment SET tracking_number = %s WHERE id = %s", t, 2)
        t = tx.http("PUT", "https://larkspur-labels.s3.eu-central-1.amazonaws.com/labels", t, 45)
        tx.log("info", f"Label created via {carrier}", t, carrier=carrier)
    return tx.finish(t + lognormal(2) / 1000)


def job_tracking(trace, t, carrier=None):
    carrier = carrier or R.choice(CARRIERS)
    tx = Tx(trace, JOBS, "fulfillment.tasks.tracking.sync_tracking_updates", TASK_OP, t)
    tx.tags["carrier"] = carrier
    t = tx.db("SELECT id, tracking_number FROM shipment WHERE carrier = %s AND delivered_at IS NULL", t, 12)
    degraded = t in STORY.carrier_degraded
    for _ in range(R.randint(2, 5)):
        t = tx.http("GET", f"https://api.{carrier}.example/v2/tracking", t, 1400 if degraded else 260, 0.5)
        t = tx.db("UPDATE shipment SET status = %s, eta = %s WHERE id = %s", t, 3)
    tx.log("info", f"Synced tracking updates from {carrier}", t, carrier=carrier)
    return tx.finish(t + lognormal(2) / 1000)


def job_reconcile(trace, t):
    warehouse = R.choice(WAREHOUSES)
    tx = Tx(trace, JOBS, "fulfillment.tasks.stock.reconcile_stock", TASK_OP, t)
    t = tx.http("GET", f"https://wms.larkspur.example/exports/{warehouse}/stock.csv", t, 4200, 0.2)
    for _ in range(6):
        t = tx.db("UPDATE stock_level SET on_hand = data.on_hand FROM (VALUES %s) AS data WHERE stock_level.sku = data.sku", t, 900, 0.3)
    tx.log("info", f"Stock reconciled for {warehouse}", t, warehouse=warehouse)
    return tx.finish(t + lognormal(30) / 1000)


# --- storefront-web ----------------------------------------------------------


def web_tx(trace, route, path, t, name=None, first_load=None):
    """A browser transaction; a third of views are full page loads, the rest SPA navigations."""
    pageload = R.random() < 0.35 if first_load is None else first_load
    op = "pageload" if pageload else "navigation"
    tx = Tx(trace, WEB, route, op, t, None, {"url": site(trace.env) + path, "headers": {"User-Agent": trace.device.agent}})
    if pageload:
        mobile = trace.device.family in ("iPhone", "Pixel 8")
        slowdown = 1.7 if mobile else 1.0
        file = sourcemaps.bundle_file(tx.release)
        ttfb = lognormal(120 * slowdown, 0.5)
        tx.span("browser", "request", t, ttfb * 0.6)
        tx.span("browser", "response", t + ttfb * 0.6 / 1000, ttfb * 0.4)
        ready = t + ttfb / 1000
        for op_name, name_, ms, size in (("resource.script", f"/{file}", 240, 412_000), ("resource.css", "/styles-K4F9Q2ZD.css", 60, 38_000),
                                         ("resource.img", f"/images/{R.choice(SLUGS)}-800.webp", 310, 96_000)):
            tx.span(op_name, name_, ready, lognormal(ms * slowdown, 0.6), {"http.response_content_length": size})
        load_ms = ttfb + lognormal(520 * slowdown, 0.45)
        tx.span("browser", "domContentLoadedEvent", ready, load_ms * 0.6)
        tx.span("browser", "loadEvent", ready, load_ms)
        lcp = load_ms * R.uniform(1.05, 1.9)
        tx.measurements = {
            "ttfb": {"value": ttfb, "unit": "millisecond"}, "fcp": {"value": load_ms * R.uniform(0.6, 0.9), "unit": "millisecond"},
            "lcp": {"value": lcp, "unit": "millisecond"}, "cls": {"value": max(0, R.gauss(0.05, 0.05)), "unit": ""},
            "inp": {"value": lognormal(96, 0.6), "unit": "millisecond"},
        }
        t = ready + load_ms * 0.4 / 1000
    else:
        t += lognormal(18) / 1000
    return tx, t


def page(route, path_of, calls):
    """A page view: render, then its API calls; page_* differ only by route and calls."""
    def view(trace, t):
        path = path_of() if callable(path_of) else path_of
        tx, t = web_tx(trace, route, path, t)
        ends = [t]
        for method, api_path, handler in calls(path):
            end, _ = tx.call(method, api_host(trace.env) + api_path, t + R.uniform(0, 0.03), partial(handler, trace))
            ends.append(end)
            trace.child_error = NO_ERROR
        return tx.finish(max(ends) + lognormal(35) / 1000)
    return view


page_home = page("/", "/", lambda p: [("GET", f"/api/v2/categories/{R.choice(CATEGORIES)}/products",
                                       lambda trace, parent, start: api_category(trace, parent, start, R.choice(CATEGORIES)))])
page_category = page("/category/:slug", lambda: f"/category/{R.choice(CATEGORIES)}",
                     lambda p: [("GET", f"/api/v2/categories{p[9:]}/products",
                                 lambda trace, parent, start: api_category(trace, parent, start, p[10:]))])
page_product = page("/products/:slug", lambda: f"/products/{R.choice(SLUGS)}",
                    lambda p: [("GET", f"/api/v2{p}", lambda trace, parent, start: api_product(trace, parent, start, p[10:]))])
page_cart = page("/cart", "/cart", lambda p: [("GET", "/api/v2/cart", api_cart)])
page_orders = page("/account/orders", "/account/orders", lambda p: [("GET", "/api/v2/orders?page=1&size=20", api_orders)])


def page_search(trace, t):
    term = R.choice(SEARCHES)
    tx, t = web_tx(trace, "/search", f"/search?q={term.replace(' ', '+')}", t)
    end, _ = tx.call("GET", f"{api_host(trace.env)}/api/v2/search?q={term.replace(' ', '+')}", t,
                     lambda parent, start: api_search(trace, parent, start, term))
    trace.child_error = NO_ERROR
    return tx.finish(end + lognormal(25) / 1000)


def page_add_to_cart(trace, t):
    tx, t = web_tx(trace, "/products/:slug", f"/products/{R.choice(SLUGS)}", t, first_load=False)
    t = tx.span("ui.action.click", "lsp-product-detail button.add-to-cart", t, lognormal(9))
    end, _ = tx.call("POST", f"{api_host(trace.env)}/api/v2/cart/items", t,
                     lambda parent, start: api_add_item(trace, parent, start))
    trace.child_error = NO_ERROR
    return tx.finish(end + lognormal(10) / 1000)


def page_checkout(trace, t):
    tx, t = web_tx(trace, "/checkout", "/checkout", t, first_load=False)
    if tx.fail_at("load"):
        return tx.finish(t + lognormal(80) / 1000)
    t = tx.span("ui.action.click", "lsp-payment-step button[type=submit]", t + R.uniform(0.2, 0.6), lognormal(11))
    end, error = tx.call("POST", f"{api_host(trace.env)}/api/v2/checkout/submit", t,
                         lambda parent, start: api_checkout(trace, parent, start))
    if error:
        tx.log("warn", f"Checkout failed with HTTP {error[0]}", end, **{"http.status_code": error[0]})
    trace.child_error = NO_ERROR
    return tx.finish(end + lognormal(30) / 1000)


ENTRIES = {
    "page_home": page_home, "page_category": page_category, "page_product": page_product, "page_search": page_search,
    "page_cart": page_cart, "page_add_to_cart": page_add_to_cart, "page_checkout": page_checkout, "page_orders": page_orders,
    "webhook_carrier": carrier_webhook, "webhook_psp": pay_webhook, "task_nightly_export": api_job,
    "task_label": lambda trace, t: job_label(trace, None, t), "task_allocate": lambda trace, t: job_allocate(trace, None, t),
    "task_tracking": job_tracking, "task_reconcile": job_reconcile,
}

# Sampled traces per hour at an ordinary evening peak.
SHOPPER_TRAFFIC = (("page_home", 15), ("page_category", 34), ("page_product", 48), ("page_search", 30), ("page_cart", 11),
                   ("page_add_to_cart", 16), ("page_checkout", 18), ("page_orders", 6))
QUIET_TRAFFIC = (("webhook_carrier", 5), ("webhook_psp", 3.5))
REPEAT_VISIT = 0.4


def visitor(env, devices=()):
    choices = [(d, w) for d, w in DEVICES if not devices or d.browser in devices]
    device = pick(choices)
    user = shopper(env)
    return user, device


def run(entry, env, t):
    user, device = visitor(env)
    return ENTRIES[entry](Trace(env, t, user, device), t)


def run_task(entry, env, t):
    return ENTRIES[entry](Trace(env, t), t)


def is_browser_entry(entry):
    return entry.startswith("page_")


def run_issue(issue, t):
    env = STAGING if issue.staging_only or R.random() < issue.staging else PROD
    planted = [issue] + [ISSUES[k] for k in issue.cascade]
    sampled = R.random() < issue.trace_keep
    if not is_browser_entry(issue.entry):
        return ENTRIES[issue.entry](Trace(env, t, None, None, planted, sampled), t)
    # People retry: a broken button is often the same customer hitting it three times.
    if issue.recent_visitors and R.random() < REPEAT_VISIT:
        user, device = R.choice(issue.recent_visitors)
    else:
        user, device = visitor(env, issue.only_devices)
        if R.random() < issue.anonymous:
            user = anon_of(user)
        issue.recent_visitors = (issue.recent_visitors + [(user, device)])[-8:]
    return ENTRIES[issue.entry](Trace(env, t, user, device, planted, sampled), t)


# --- Logs that are not about one request -------------------------------------


def emit_log(project, env, release, t, level, body, attributes, trace=None, span=None, server=None, user=None):
    typed = {
        "sentry.environment": {"type": "string", "value": env},
        "sentry.release": {"type": "string", "value": release},
        "sentry.sdk.name": {"type": "string", "value": SDK[project]["name"]},
    }
    if server:
        typed["server.address"] = {"type": "string", "value": server}
    if user is not None and user.id:
        typed["user.id"] = {"type": "string", "value": user.id}
    for key, value in attributes.items():
        kind = "boolean" if isinstance(value, bool) else "integer" if isinstance(value, int) else "double" if isinstance(value, float) else "string"
        typed[key] = {"type": kind, "value": value}
    record = {"timestamp": t, "level": level, "severity_number": SEVERITY[level], "body": body, "attributes": typed}
    if trace:
        record["trace_id"] = trace
    if span:
        record["span_id"] = span
    OUT.log(project, record)


def ms():
    return R.randint(4, 900)


BACKGROUND = {
    API: [
        (40, "info", lambda: f"HikariPool-1 stats (total=30, active={R.randint(2, 14)}, idle={R.randint(6, 26)}, waiting=0)", "com.zaxxer.hikari.pool.HikariPool"),
        (30, "info", lambda: f"Evicted {R.randint(40, 900)} entries from cache catalog::product", "com.larkspur.commerce.catalog.CatalogCache"),
        (22, "debug", lambda: f"Refreshing price list {R.choice(('EUR', 'GBP', 'CHF'))}: {R.randint(1800, 4200)} variants in {ms()}ms", "com.larkspur.commerce.pricing.PriceListRefresher"),
        (18, "info", lambda: f"Swept {R.randint(2, 180)} abandoned carts older than 30 days", "com.larkspur.commerce.cart.AbandonedCartSweeper"),
        (9, "warn", lambda: f"Slow query ({R.randint(1000, 2600)}ms): SELECT p.id, p.slug, ts_rank(p.search_vector, q)", "com.larkspur.commerce.db.SlowQueryLogger"),
        (5, "warn", lambda: f"Rate limit exceeded for {R.randint(1, 223)}.{R.randint(0, 255)}.{R.randint(0, 255)}.{R.randint(1, 254)} on /api/v2/search", "com.larkspur.commerce.security.RateLimitFilter"),
        (1, "error", lambda: f"Failed to publish ORDER_PLACED to analytics: timeout after {R.randint(2000, 5000)}ms", "com.larkspur.commerce.analytics.EventPublisher"),
    ],
    PAY: [
        (40, "info", lambda: f"Settlement batch {R.randint(10000, 99999)} reconciled: {R.randint(3, 240)} charges", "com.larkspur.payments.settlement.SettlementJob"),
        (28, "debug", lambda: f"PSP circuit breaker state=CLOSED failureRate={R.uniform(0, 3):.1f}%", "com.larkspur.payments.psp.GatewayHealth"),
        (18, "info", lambda: f"Refund re_{R.getrandbits(40):010x} issued for order {order_id()}", "com.larkspur.payments.RefundService"),
        (6, "warn", lambda: f"3-D Secure challenge abandoned for charge ch_{R.getrandbits(40):010x}", "com.larkspur.payments.ChargeService"),
    ],
    JOBS: [
        (40, "info", lambda: f"celery@worker-{R.randint(0, 5)} heartbeat: {R.randint(0, 8)} active, {R.randint(0, 140)} reserved", "celery.worker"),
        (30, "info", lambda: f"Queue fulfillment depth={R.randint(0, 90)}", "fulfillment.monitoring"),
        (22, "debug", lambda: f"Carrier token refreshed for {R.choice(CARRIERS)}", "fulfillment.carriers"),
        (16, "info", lambda: f"Picking list generated for {R.choice(WAREHOUSES)}: {R.randint(4, 140)} lines", "fulfillment.tasks.picking"),
        (5, "warn", lambda: f"Stock below safety level for {sku()} in {R.choice(WAREHOUSES)}", "fulfillment.tasks.stock"),
    ],
    WEB: [
        (40, "info", lambda: f"Cart restored from storage with {R.randint(1, 6)} lines", "storefront.cart"),
        (30, "info", lambda: f"Experiment 'pdp-gallery-v2' assigned variant {R.choice('AB')}", "storefront.experiments"),
        (14, "debug", lambda: f"Prefetched route /category/{R.choice(CATEGORIES)} in {ms()}ms", "storefront.router"),
        (7, "warn", lambda: f"Slow API response from /api/v2/search: {R.randint(1400, 4000)}ms", "storefront.http"),
    ],
}

# Log records per hour for a Project: (always on, plus this much at peak demand).
LOG_RATE = {API: (70, 360), PAY: (40, 130), JOBS: (130, 150), WEB: (10, 190)}


def incident_logs(t, hours):
    """The extra noise an outage makes, which is what makes the Logs timeline tell the story."""
    bursts = [
        (STORY.db_pool, API, PROD, "error", 1500, lambda: f"Could not get JDBC connection: HikariPool-1 timed out after 30000ms (waiting={R.randint(40, 210)})", "com.zaxxer.hikari.pool.HikariPool"),
        (STORY.db_pool, API, PROD, "warn", 900, lambda: f"Slow query ({R.randint(4000, 28000)}ms): UPDATE stock_reservation SET quantity = quantity + ?", "com.larkspur.commerce.db.SlowQueryLogger"),
        (STORY.psp_outage, PAY, PROD, "error", 1900, lambda: f"PSP request failed: POST /v1/payment_intents read timed out after 10000ms (attempt {R.randint(1, 3)})", "com.larkspur.payments.psp.StripeGateway"),
        (STORY.psp_outage, PAY, PROD, "warn", 500, lambda: f"PSP circuit breaker state=OPEN failureRate={R.uniform(52, 94):.1f}%", "com.larkspur.payments.psp.GatewayHealth"),
        (STORY.psp_outage, API, PROD, "warn", 700, lambda: f"Order {order_id()} left in PENDING_PAYMENT", "com.larkspur.commerce.checkout.CheckoutService"),
        (STORY.redis_failover, API, PROD, "error", 2100, lambda: "Redis command timed out, falling back to Postgres for catalog lookups", "com.larkspur.commerce.catalog.CatalogCache"),
        (STORY.redis_failover, JOBS, PROD, "error", 500, lambda: "Cannot connect to redis://redis-master.data.svc:6379/0: Connection refused. Trying again in 2.00 seconds", "celery.worker.consumer"),
        (STORY.coupon_bug, API, PROD, "error", 90, lambda: f"Coupon {R.choice(('AUTUMN15', 'WELCOME10', 'SOIL5'))} is expired but still referenced by {R.randint(1, 30)} open carts", "com.larkspur.commerce.promo.CouponRules"),
        (STORY.carrier_degraded, JOBS, PROD, "warn", 260, lambda: f"Carrier {R.choice(CARRIERS)} responded in {R.randint(4000, 14000)}ms (p95 budget 2000ms)", "fulfillment.carriers"),
        (STORY.carrier_degraded, JOBS, PROD, "warn", 90, lambda: f"Queue fulfillment depth={R.randint(900, 4200)}, consumers lagging", "fulfillment.monitoring"),
    ]
    for window, project, env, level, per_hour, body, logger in bursts:
        if t in window:
            for _ in range(poisson(per_hour * hours * world.LOG_SCALE)):
                at = t + R.uniform(0, hours * HOUR)
                release = release_at(project, env, at)
                emit_log(project, env, release, at, level, body(), {"logger.name": logger}, None, None, pod(project, release))


def background_logs(t, hours):
    for project, templates in BACKGROUND.items():
        steady_rate, peak_rate = LOG_RATE[project]
        count = poisson((steady_rate + peak_rate * shoppers(t)) * hours * world.LOG_SCALE)
        table = [(row, row[0]) for row in templates]
        for _ in range(count):
            _, level, body, logger = pick(table)
            at = t + R.uniform(0, hours * HOUR)
            env = PROD if R.random() < 0.9 else STAGING
            release = release_at(project, env, at)
            emit_log(project, env, release, at, level, body(), {"logger.name": logger}, None, None,
                     None if project is WEB else pod(project, release))


# --- The clock ---------------------------------------------------------------

CRON_EVERY = 30 * 60


def crossings(t0, t1, every):
    first = math.ceil(t0 / every)
    return [k * every for k in range(first, math.ceil(t1 / every))]


def emit_window(t0, t1):
    hours = (t1 - t0) / HOUR
    middle = (t0 + t1) / 2
    demand = shoppers(middle) * hours * world.SCALE
    between = lambda: t0 + R.random() * (t1 - t0)

    for entry, peak in SHOPPER_TRAFFIC:
        for _ in range(poisson(peak * demand)):
            run(entry, PROD, between())
        # Staging is QA clicking around in office hours.
        for _ in range(poisson(peak * 0.1 * office_hours(middle) * hours * world.SCALE)):
            run(entry, STAGING, between())
    for entry, per_hour in QUIET_TRAFFIC:
        for _ in range(poisson(per_hour * hours * world.SCALE)):
            run_task(entry, PROD, between())

    for at in crossings(t0, t1, CRON_EVERY):
        if R.random() < min(1.0, world.SCALE * 2):
            run_task("task_tracking", PROD, at + R.uniform(0, 4))
    for at in crossings(t0, t1, DAY):
        for delay in (2 * HOUR, 2 * HOUR + 40, 2 * HOUR + 80):
            run_task("task_reconcile", PROD, at + delay)

    for issue in ISSUES.values():
        for _ in range(poisson(issue.rate(middle) * hours * world.SCALE)):
            run_issue(issue, between())

    background_logs(t0, hours)
    incident_logs(t0, hours)
