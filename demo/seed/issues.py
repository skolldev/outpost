"""The catalogue of things going wrong at Larkspur.

Each Issue says what the failure looks like (exception chain, frames), which request it
hits, and when it happens. Rates come from the shared Story, so an Issue spikes exactly
when the logs, traces and uptime checks say it should. Variable data lives in exception
*values* only: frames and types stay fixed, so Outpost's own fingerprinting does the
grouping, and an Issue here is an Issue in the UI.
"""

import math
import re
from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Callable

from sourcemaps import app, vendor
from sources import python_context
import world
from world import (API, DAY, HOUR, JOBS, MINUTE, PAY, RC_RELEASE, RELEASES, STORY, WEB, CARRIERS, R, SLUGS, WAREHOUSES,
                   deployed, midnight, office_hours, order_id, shoppers, sku, steady)

# --- Rates: events per hour as a function of time ---------------------------

AVERAGE_DEMAND = 0.42  # mean of shoppers(t), so "per_day" means roughly what it says


def chronic(per_day, curve=shoppers, since=None, until=None):
    """A background failure rate that follows traffic."""
    def rate(t):
        if (since is not None and t < since) or (until is not None and t >= until):
            return 0.0
        return per_day / 24 / (AVERAGE_DEMAND if curve is shoppers else 1) * curve(t)
    return rate


def during(window, per_hour, curve=steady):
    return lambda t: per_hour * curve(t) if t in window else 0.0


def after_deploys(project, peak_per_hour, half_life=18 * MINUTE):
    """Stale tabs asking for chunks that the deploy just deleted."""
    def rate(t):
        total = 0.0
        for _, at in RELEASES[project.slug][1:]:
            if at <= t < at + 4 * HOUR:
                total += peak_per_hour * math.exp(-(t - at) / half_life)
        return total * min(shoppers(t), 1.0)
    return rate


def plus(*rates):
    return lambda t: sum(r(t) for r in rates)


# --- Exceptions --------------------------------------------------------------

JAVA_FRAME = re.compile(r"^(.+)\.([^.]+)\((.+?)(?::(\d+))?\)$")
OWN_CODE = "com.larkspur."


def _java_frame(text):
    module, function, filename, lineno = JAVA_FRAME.match(text).groups()
    frame = {"module": module, "function": function, "filename": filename, "in_app": module.startswith(OWN_CODE)}
    if lineno:
        frame["lineno"] = int(lineno)
    return frame


HTTP_STACK = [_java_frame(f) for f in """
java.lang.Thread.run(Thread.java:1583)
org.apache.tomcat.util.threads.ThreadPoolExecutor$Worker.run(ThreadPoolExecutor.java:659)
org.apache.tomcat.util.threads.ThreadPoolExecutor.runWorker(ThreadPoolExecutor.java:1190)
org.apache.tomcat.util.net.SocketProcessorBase.run(SocketProcessorBase.java:52)
org.apache.coyote.AbstractProtocol$ConnectionHandler.process(AbstractProtocol.java:903)
org.apache.catalina.connector.CoyoteAdapter.service(CoyoteAdapter.java:346)
org.apache.catalina.core.StandardWrapperValve.invoke(StandardWrapperValve.java:167)
org.springframework.security.web.FilterChainProxy.doFilter(FilterChainProxy.java:191)
io.sentry.spring.boot4.SentryTracingFilter.doFilterInternal(SentryTracingFilter.java:124)
org.springframework.web.filter.OncePerRequestFilter.doFilter(OncePerRequestFilter.java:116)
jakarta.servlet.http.HttpServlet.service(HttpServlet.java:658)
org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:885)
org.springframework.web.servlet.DispatcherServlet.doDispatch(DispatcherServlet.java:1089)
org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerAdapter.handleInternal(RequestMappingHandlerAdapter.java:866)
org.springframework.web.method.support.InvocableHandlerMethod.invokeForRequest(InvocableHandlerMethod.java:191)
""".split()]

SPRING_TX = """
org.springframework.aop.framework.CglibAopProxy$DynamicAdvisedInterceptor.intercept(CglibAopProxy.java:728)
org.springframework.transaction.interceptor.TransactionInterceptor.invoke(TransactionInterceptor.java:119)
org.springframework.transaction.interceptor.TransactionAspectSupport.invokeWithinTransaction(TransactionAspectSupport.java:392)
""".split()

JDBC = """
org.springframework.jdbc.core.JdbcTemplate.execute(JdbcTemplate.java:407)
com.zaxxer.hikari.pool.HikariProxyPreparedStatement.executeUpdate(HikariProxyPreparedStatement.java)
org.postgresql.jdbc.PgPreparedStatement.executeUpdate(PgPreparedStatement.java:150)
org.postgresql.core.v3.QueryExecutorImpl.processResults(QueryExecutorImpl.java:2733)
""".split()


def _split(fqcn):
    module, _, name = fqcn.rpartition(".")
    return module, name


def java(fqcn, value, *frames, handled=False, base=HTTP_STACK):
    """One link of a Java exception chain. Frames are oldest-first, as Sentry stores them."""
    module, name = _split(fqcn)
    return {
        "type": name, "module": module, "value": value,
        "mechanism": {"type": "generic" if handled else "UncaughtExceptionHandler", "handled": handled},
        "stacktrace": {"frames": base + [_java_frame(f) for f in frames]},
    }


def js(type_name, value, frames, handled=False, mechanism="onerror"):
    return {"type": type_name, "value": value, "mechanism": {"type": mechanism, "handled": handled}, "_js": frames}


def py_app(path, function, snippet, variables=None):
    frame = {"filename": path, "abs_path": f"/app/{path}", "function": function,
             "module": path[:-3].replace("/", "."), "in_app": True, **python_context(path, snippet)}
    if variables:
        frame["vars"] = variables
    return frame


def py_lib(path, function, lineno, line):
    return {"filename": path, "abs_path": f"/usr/local/lib/python3.12/site-packages/{path}", "function": function,
            "module": path[:-3].replace("/", "."), "lineno": lineno, "context_line": "    " + line, "in_app": False}


def py(fqcn, value, frames, handled=False):
    module, name = _split(fqcn)
    exception = {"type": name, "value": value, "mechanism": {"type": "celery", "handled": handled},
                 "stacktrace": {"frames": CELERY_STACK + frames}}
    if module:
        exception["module"] = module
    return exception


CELERY_STACK = [
    py_lib("celery/app/trace.py", "trace_task", 453, "R = retval = fun(*args, **kwargs)"),
    py_lib("sentry_sdk/integrations/celery/__init__.py", "_inner", 318, "return f(*args, **kwargs)"),
    py_lib("celery/app/trace.py", "__protected_call__", 736, "return self.run(*args, **kwargs)"),
]


# Angular's dispatch path, shared by everything that starts from a click or a change-detection pass.
def ng_event():
    return [
        vendor("node_modules/zone.js/fesm2015/zone.js", "ZoneTask.invokeTask", 1185),
        vendor("node_modules/zone.js/fesm2015/zone.js", "invokeTask", 402),
        vendor("node_modules/@angular/core/fesm2022/core.mjs", "executeListenerWithErrorHandling", 26841),
        vendor("node_modules/@angular/core/fesm2022/core.mjs", "wrapListenerIn_markDirtyAndPreventDefault", 26870),
    ]


def ng_cd():
    return [
        vendor("node_modules/zone.js/fesm2015/zone.js", "ZoneDelegate.invoke", 369),
        vendor("node_modules/@angular/core/fesm2022/core.mjs", "ApplicationRef.tick", 31905),
        vendor("node_modules/@angular/core/fesm2022/core.mjs", "detectChangesInternal", 15021),
        vendor("node_modules/@angular/core/fesm2022/core.mjs", "refreshView", 14873),
        vendor("node_modules/@angular/core/fesm2022/core.mjs", "executeTemplate", 12211),
    ]


def rx():
    return [
        vendor("node_modules/rxjs/dist/esm/internal/operators/OperatorSubscriber.js", "OperatorSubscriber._next", 13),
        vendor("node_modules/rxjs/dist/esm/internal/Subscriber.js", "Subscriber.next", 34),
    ]


# --- The catalogue -----------------------------------------------------------


@dataclass
class Issue:
    key: str
    project: object
    render: Callable  # x -> exception chain (primary last), or a str for a message event
    rate: Callable  # t -> events/hour in production
    entry: str  # which request or task the failure happens in (see traffic.ENTRIES)
    level: str = "error"
    stage: str = None  # where in the request it fails; None = at the very end
    stall: tuple = None  # (op, description, ms, status): the span that hung before it failed
    span_status: str = "internal_error"  # ignored for storefront Issues: a JS error doesn't fail the page load
    http_status: int = 500
    log: Callable = None  # x -> error log line emitted alongside the Event
    staging: float = 0.04  # share of events in staging
    staging_only: bool = False
    cascade: tuple = ()  # Issues raised further up the same trace
    only_devices: tuple = ()  # browser names, for browser-specific bugs
    anonymous: float = 0.25  # share of events without a known Application User
    tags: Callable = None  # x -> extra tags
    extra: Callable = None  # x -> extra context
    fingerprint: list = None
    attachment: Callable = None  # x -> (filename, content type, bytes)
    release: str = None  # force a build, for Issues tied to one
    trace_keep: float = 0.1  # share of occurrences whose trace was sampled; 1.0 for the Issues the story relies on
    resolved: bool = False
    example_event: str = field(default=None, repr=False)
    recent_visitors: list = field(default_factory=list, repr=False)


def values(x):
    """Variable data for one occurrence."""
    return SimpleNamespace(
        order=order_id(), sku=sku(), cart=R.randint(880000, 999999), slug=R.choice(SLUGS),
        ms=R.randint(30000, 30400), attempt=R.randint(1, 4), shipment=R.randint(220000, 389999),
        carrier=R.choice(CARRIERS), warehouse=R.choice(WAREHOUSES), row=R.randint(1200, 48000),
        charge=f"ch_{R.getrandbits(64):016x}", amount=R.randint(1500, 28000), token=f"{R.getrandbits(48):012x}",
        chunk=f"{R.getrandbits(32):08X}", trace=x,
    )


CART_ADD = ["com.larkspur.commerce.cart.CartController.addItem(CartController.java:58)",
            "com.larkspur.commerce.cart.CartService$$SpringCGLIB$$0.addItem(<generated>)", *SPRING_TX,
            "com.larkspur.commerce.cart.CartService.addItem(CartService.java:97)"]
CHECKOUT = ["com.larkspur.commerce.checkout.CheckoutController.submit(CheckoutController.java:44)",
            "com.larkspur.commerce.checkout.CheckoutService.submit(CheckoutService.java:131)"]
PRICING = [*CHECKOUT, "com.larkspur.commerce.checkout.PricingEngine.price(PricingEngine.java:72)"]
HIKARI = """
org.springframework.orm.jpa.JpaTransactionManager.doBegin(JpaTransactionManager.java:466)
org.hibernate.internal.SessionImpl.connection(SessionImpl.java:548)
com.zaxxer.hikari.HikariDataSource.getConnection(HikariDataSource.java:100)
com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:162)
com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:686)
""".split()
FEIGN = ["com.larkspur.commerce.payments.PaymentsClient.charge(PaymentsClient.java:37)",
         "feign.SynchronousMethodHandler.invoke(SynchronousMethodHandler.java:100)",
         "feign.SynchronousMethodHandler.executeAndDecode(SynchronousMethodHandler.java:142)"]
REDIS = ["org.springframework.data.redis.cache.RedisCache.get(RedisCache.java:230)",
         "io.lettuce.core.protocol.AsyncCommand.await(AsyncCommand.java:83)",
         "io.lettuce.core.internal.Exceptions.bubble(Exceptions.java:83)"]
CHARGE = ["com.larkspur.payments.ChargeController.create(ChargeController.java:51)",
          "com.larkspur.payments.ChargeService.charge(ChargeService.java:88)"]
PSP = [*CHARGE, "com.larkspur.payments.psp.StripeGateway.confirm(StripeGateway.java:64)",
       "com.stripe.net.ApiResource.request(ApiResource.java:181)",
       "com.stripe.net.LiveStripeResponseGetter.request(LiveStripeResponseGetter.java:99)"]
WEBHOOK = ["com.larkspur.payments.webhooks.PspWebhookController.receive(PspWebhookController.java:39)",
           "com.larkspur.payments.webhooks.PspWebhookService.handle(PspWebhookService.java:62)"]
SEARCH = ["com.larkspur.commerce.search.SearchController.search(SearchController.java:33)",
          "com.larkspur.commerce.search.ProductSearchRepository.fullText(ProductSearchRepository.java:81)",
          "org.springframework.jdbc.core.JdbcTemplate.query(JdbcTemplate.java:733)",
          "org.postgresql.jdbc.PgStatement.executeQuery(PgStatement.java:255)"]
FEED = """
java.lang.Thread.run(Thread.java:1583)
java.util.concurrent.ThreadPoolExecutor$Worker.run(ThreadPoolExecutor.java:642)
java.util.concurrent.ThreadPoolExecutor.runWorker(ThreadPoolExecutor.java:1144)
org.springframework.aop.interceptor.AsyncExecutionInterceptor.lambda$invoke$0(AsyncExecutionInterceptor.java:114)
""".split()
FEED_STACK = [_java_frame(f) for f in FEED]


def api_issues(s):
    return [
        Issue("cart_duplicate", API, lambda x: [
            java("org.postgresql.util.PSQLException",
                 f'ERROR: duplicate key value violates unique constraint "uq_cart_item_cart_sku"\n'
                 f"  Detail: Key (cart_id, sku)=({x.cart}, {x.sku}) already exists.", *JDBC),
            java("org.springframework.dao.DuplicateKeyException",
                 'PreparedStatementCallback; SQL [INSERT INTO cart_item (cart_id, sku, quantity) VALUES (?, ?, ?)]; '
                 'ERROR: duplicate key value violates unique constraint "uq_cart_item_cart_sku"',
                 *CART_ADD, *JDBC[:1]),
        ], chronic(46), "page_add_to_cart", stage="persist", span_status="already_exists", http_status=409,
            log=lambda x: f"Failed to add {x.sku} to cart {x.cart}: duplicate line (double submit?)"),

        Issue("reservation_conflict", API, lambda x: [
            java("org.springframework.orm.ObjectOptimisticLockingFailureException",
                 f'Row was updated or deleted by another transaction (or unsaved-value mapping was incorrect): '
                 f'[com.larkspur.commerce.inventory.StockReservation#{x.sku}]',
                 *CHECKOUT, "com.larkspur.commerce.inventory.ReservationService.reserve(ReservationService.java:76)",
                 "org.springframework.orm.jpa.JpaTransactionManager.doCommit(JpaTransactionManager.java:568)"),
        ], plus(chronic(9), during(s.autumn_sale, 26, shoppers)), "page_checkout", level="warning", stage="reserve",
            span_status="aborted", http_status=409,
            log=lambda x: f"Stock reservation conflict on {x.sku}, order rejected after 3 attempts"),

        Issue("insufficient_stock", API, lambda x: [
            java("com.larkspur.commerce.inventory.InsufficientStockException",
                 f"Only {R.randint(0, 2)} of {x.sku} left in {x.warehouse}, requested {R.randint(3, 8)}",
                 *CHECKOUT, "com.larkspur.commerce.inventory.ReservationService.reserve(ReservationService.java:58)",
                 handled=True),
        ], plus(chronic(18), during(s.autumn_sale, 14, shoppers)), "page_checkout", level="warning", stage="reserve",
            span_status="failed_precondition", http_status=409),

        Issue("hikari_exhausted", API, lambda x: [
            java("java.sql.SQLTransientConnectionException",
                 f"HikariPool-1 - Connection is not available, request timed out after {x.ms}ms "
                 f"(total=30, active=30, idle=0, waiting={R.randint(40, 210)}).", *CHECKOUT, *HIKARI),
            java("org.hibernate.exception.JDBCConnectionException", "Unable to acquire JDBC Connection",
                 *CHECKOUT, *HIKARI[:3]),
            java("org.springframework.transaction.CannotCreateTransactionException",
                 "Could not open JPA EntityManager for transaction", *CHECKOUT, *SPRING_TX, *HIKARI[:1]),
        ], during(s.db_pool, 170, shoppers), "page_checkout", trace_keep=1.0, stage="validate", level="fatal",
            stall=("db.connection", "HikariPool-1 getConnection", 30000, "resource_exhausted"),
            span_status="resource_exhausted", http_status=503, cascade=("web_http_5xx",), resolved=True,
            log=lambda x: "HikariPool-1 - Connection is not available, request timed out after 30000ms"),

        Issue("psp_timeout_feign", API, lambda x: [
            java("java.net.SocketTimeoutException", "Read timed out", *CHECKOUT, *FEIGN,
                 "sun.nio.ch.NioSocketImpl.timedRead(NioSocketImpl.java:278)"),
            java("feign.RetryableException",
                 "Read timed out executing POST http://payments-service.payments.svc:8080/v1/charges",
                 *CHECKOUT, *FEIGN),
        ], plus(during(s.psp_outage, 150, shoppers), chronic(1.2)), "page_checkout", trace_keep=1.0, stage="charge",
            span_status="deadline_exceeded", http_status=504, cascade=("web_http_5xx",),
            log=lambda x: f"Payment for order {x.order} timed out after 10000ms, order left PENDING_PAYMENT"),

        Issue("coupon_npe", API, lambda x: [
            java("java.lang.NullPointerException",
                 'Cannot invoke "com.larkspur.commerce.promo.Coupon.getMinimumSpend()" because "coupon" is null',
                 *PRICING, "com.larkspur.commerce.promo.CouponRules.apply(CouponRules.java:112)"),
        ], during(s.coupon_bug, 18, shoppers), "page_checkout", trace_keep=1.0, stage="validate", resolved=True,
            release="commerce-api@2.41.0", cascade=("web_http_5xx",), tags=lambda x: {"promo.code": R.choice(("AUTUMN15", "WELCOME10", "SOIL5"))},
            log=lambda x: "Pricing failed for order: expired coupon code resolved to null"),

        Issue("redis_timeout", API, lambda x: [
            java("io.lettuce.core.RedisCommandTimeoutException", "Command timed out after 1 second(s)",
                 "com.larkspur.commerce.catalog.ProductController.get(ProductController.java:41)",
                 "com.larkspur.commerce.catalog.ProductService$$SpringCGLIB$$0.bySlug(<generated>)", *REDIS),
            java("org.springframework.dao.QueryTimeoutException", "Redis command timed out",
                 "com.larkspur.commerce.catalog.ProductController.get(ProductController.java:41)",
                 "com.larkspur.commerce.catalog.ProductService$$SpringCGLIB$$0.bySlug(<generated>)", *REDIS[:1]),
        ], plus(during(s.redis_failover, 300, shoppers), chronic(2.5)), "page_product", trace_keep=1.0, stage="cache",
            stall=("cache.get", "GET catalog::product", 1000, "deadline_exceeded"), span_status="deadline_exceeded",
            http_status=500, resolved=True,
            log=lambda x: "Redis command timed out, falling back to Postgres for catalog lookups"),

        Issue("search_timeout", API, lambda x: [
            java("org.postgresql.util.PSQLException", "ERROR: canceling statement due to statement timeout", *SEARCH),
            java("org.springframework.dao.QueryTimeoutException",
                 "PreparedStatementCallback; SQL [SELECT p.id, p.slug, ts_rank(p.search_vector, q) AS rank FROM product p, "
                 "plainto_tsquery('simple', ?) q WHERE p.search_vector @@ q ORDER BY rank DESC LIMIT 48]", *SEARCH[:3]),
        ], chronic(14, since=deployed(API, "2.40.0")), "page_search", trace_keep=0.3, stage="query",
            stall=("db.query", "SELECT p.id, p.slug, ts_rank(p.search_vector, q) AS rank FROM product p", 5000,
                   "deadline_exceeded"), span_status="deadline_exceeded", http_status=504,
            log=lambda x: "Search query cancelled after 5000ms statement_timeout"),

        Issue("checkout_conflict", API, lambda x: [
            java("java.lang.IllegalStateException", f"Cart {x.cart} has already been checked out", *CHECKOUT,
                 "com.larkspur.commerce.cart.Cart.assertOpen(Cart.java:204)", handled=True),
        ], chronic(11), "page_checkout", level="warning", stage="validate", span_status="failed_precondition",
            http_status=409, staging=0.1),

        Issue("oom_export", API, lambda x: [
            java("java.lang.OutOfMemoryError", "Java heap space",
                 "com.larkspur.commerce.reports.OrderExportJob.run(OrderExportJob.java:66)",
                 "com.fasterxml.jackson.databind.ObjectMapper.writeValueAsBytes(ObjectMapper.java:4834)",
                 base=FEED_STACK),
        ], during(world.Window(world.ago(16, 2, 0), world.ago(16, 2, 4)), 90), "task_nightly_export", trace_keep=1.0, level="fatal",
            staging=0, anonymous=1.0, resolved=True,
            log=lambda x: "OrderExportJob aborted: Java heap space"),

        Issue("carrier_webhook_format", API, lambda x: [
            java("com.fasterxml.jackson.databind.exc.InvalidFormatException",
                 f'Cannot deserialize value of type `java.time.OffsetDateTime` from String "{R.randint(1, 28):02d}.11.2026 '
                 f'{R.randint(8, 19)}:{R.randint(10, 59)}": Failed to deserialize java.time.OffsetDateTime',
                 "com.larkspur.commerce.shipping.CarrierWebhookController.receive(CarrierWebhookController.java:47)",
                 "com.fasterxml.jackson.databind.ObjectMapper.readValue(ObjectMapper.java:3889)",
                 "com.fasterxml.jackson.databind.deser.std.StdDeserializer._parseDate(StdDeserializer.java:1320)"),
        ], chronic(7, curve=steady, since=world.workdays_ago(8, 9, 0)), "webhook_carrier", stage="parse",
            span_status="invalid_argument", http_status=400, anonymous=1.0, staging=0,
            tags=lambda x: {"carrier": "postnl"}, extra=lambda x: {"webhook.source": "postnl"}),

        Issue("carrier_429_api", API, lambda x: [
            java("org.springframework.web.client.HttpClientErrorException$TooManyRequests",
                 '429 Too Many Requests: "{"error":"rate_limited","retry_after":30}"',
                 "com.larkspur.commerce.shipping.QuoteController.quote(QuoteController.java:28)",
                 "com.larkspur.commerce.shipping.CarrierQuoteClient.fetch(CarrierQuoteClient.java:53)",
                 "org.springframework.web.client.DefaultResponseErrorHandler.handleError(DefaultResponseErrorHandler.java:186)"),
        ], during(s.carrier_degraded, 44, shoppers), "page_cart", trace_keep=1.0, stage="quote", span_status="resource_exhausted",
            http_status=502, staging=0,
            log=lambda x: f"Shipping quote from {x.carrier} failed (HTTP 429), showing fallback rates"),

        Issue("auth_expired", API, lambda x: [
            java("org.springframework.security.authentication.CredentialsExpiredException", "JWT expired",
                 "com.larkspur.commerce.security.JwtAuthenticationFilter.doFilterInternal(JwtAuthenticationFilter.java:71)",
                 "com.larkspur.commerce.security.JwtVerifier.verify(JwtVerifier.java:44)", handled=True),
        ], chronic(14), "page_orders", level="info", stage="auth", span_status="unauthenticated", http_status=401),

        Issue("slow_cleanup", API, lambda x: [
            java("org.springframework.dao.CannotAcquireLockException",
                 "PreparedStatementCallback; SQL [DELETE FROM cart WHERE updated_at < ?]; ERROR: deadlock detected",
                 "com.larkspur.commerce.cart.AbandonedCartSweeper.sweep(AbandonedCartSweeper.java:39)", *JDBC,
                 base=FEED_STACK),
        ], chronic(0.8, curve=steady), "task_nightly_export", staging=0, anonymous=1.0),
    ]


def payments_issues(s):
    return [
        Issue("psp_connection", PAY, lambda x: [
            java("java.net.SocketTimeoutException", "Read timed out", *PSP),
            java("com.stripe.exception.ApiConnectionException",
                 "IOException during API request to Stripe (https://api.stripe.com): Read timed out. "
                 "Please check your internet connection and try again.", *PSP),
        ], plus(during(s.psp_outage, 240, shoppers), chronic(3)), "page_checkout", trace_keep=1.0, stage="psp",
            stall=("http.client", "POST https://api.stripe.com/v1/payment_intents", 10000, "deadline_exceeded"),
            span_status="deadline_exceeded", http_status=504, cascade=("psp_timeout_feign", "web_http_5xx"),
            tags=lambda x: {"psp": "stripe"},
            log=lambda x: f"PSP call for {x.charge} failed: read timed out after 10000ms (attempt {x.attempt})"),

        Issue("psp_declined", PAY, lambda x: [
            java("com.stripe.exception.CardException",
                 R.choice(("Your card was declined.", "Your card has insufficient funds.",
                           "Your card does not support this type of purchase.")), *PSP, handled=True),
        ], chronic(30), "page_checkout", level="info", stage="psp", span_status="failed_precondition", http_status=402,
            tags=lambda x: {"psp": "stripe", "decline_code": R.choice(("generic_decline", "insufficient_funds", "card_not_supported"))}),

        Issue("zero_decimal_rounding", PAY, lambda x: [
            java("java.lang.ArithmeticException", "Rounding necessary", *CHARGE,
                 "com.larkspur.payments.money.MinorUnits.of(MinorUnits.java:29)",
                 "java.math.BigDecimal.longValueExact(BigDecimal.java:3679)"),
        ], chronic(4, since=deployed(PAY, "1.27.0")), "page_checkout", stage="psp", http_status=500,
            tags=lambda x: {"currency": "CHF"},
            log=lambda x: "Could not convert amount to minor units for currency CHF"),

        Issue("webhook_signature", PAY, lambda x: [
            java("com.stripe.exception.SignatureVerificationException",
                 "No signatures found matching the expected signature for payload", *WEBHOOK,
                 "com.stripe.net.Webhook$Signature.verifyHeader(Webhook.java:96)", handled=True),
        ], chronic(5, curve=steady), "webhook_psp", level="warning", stage="verify", span_status="permission_denied",
            http_status=400, anonymous=1.0, staging=0.3),

        Issue("duplicate_charge", PAY, lambda x: [
            java("com.larkspur.payments.idempotency.DuplicateChargeException",
                 f"Idempotency key {x.token} replayed with a different amount", *CHARGE,
                 "com.larkspur.payments.idempotency.IdempotencyGuard.claim(IdempotencyGuard.java:47)"),
        ], chronic(1.4), "page_checkout", stage="psp", span_status="already_exists", http_status=409),

        Issue("ssl_handshake", PAY, lambda x: [
            java("javax.net.ssl.SSLHandshakeException", "Remote host terminated the handshake", *PSP,
                 "sun.security.ssl.SSLSocketImpl.startHandshake(SSLSocketImpl.java:448)"),
        ], during(world.Window(world.ago(19, 3, 12), world.ago(19, 3, 26)), 70), "webhook_psp", stage="verify",
            http_status=500, anonymous=1.0, staging=0, resolved=True),
    ]


def worker_issues(s):
    label_post = py_app("fulfillment/tasks/labels.py", "generate_shipping_label", 'response = client.post(',
                        {"shipment_id": "281734", "self": "<Task generate_shipping_label>"})
    label_status = py_app("fulfillment/tasks/labels.py", "generate_shipping_label", "response.raise_for_status()",
                          {"shipment_id": "281734", "response": "<Response [429]>"})
    label_json = py_app("fulfillment/tasks/labels.py", "generate_shipping_label",
                        'shipment.tracking_number = label["tracking_number"]',
                        {"shipment_id": "281734", "label": "{'status': 'queued', 'reference': 'B7741'}"})
    label_s3 = py_app("fulfillment/tasks/labels.py", "generate_shipping_label", "s3.put_object(",
                      {"shipment_id": "281734"})
    requests_stack = [py_lib("requests/sessions.py", "post", 637, "return self.request(\"POST\", url, data=data, json=json, **kwargs)"),
                      py_lib("requests/sessions.py", "send", 703, "r = adapter.send(request, **kwargs)")]
    return [
        Issue("carrier_read_timeout", JOBS, lambda x: [
            py("requests.exceptions.ReadTimeout",
               f"HTTPSConnectionPool(host='api.{x.carrier}.example', port=443): Read timed out. (read timeout=15)",
               [label_post, *requests_stack,
                py_lib("requests/adapters.py", "send", 713, "raise ReadTimeout(e, request=request)")]),
        ], plus(during(s.carrier_degraded, 58, shoppers), chronic(5)), "task_label", trace_keep=1.0, stage="carrier",
            stall=("http.client", "POST https://api.dhl.example/v2/labels", 15000, "deadline_exceeded"),
            span_status="deadline_exceeded", anonymous=1.0,
            tags=lambda x: {"carrier": x.carrier, "celery.task": "generate_shipping_label"},
            extra=lambda x: {"celery-job": {"task_name": "fulfillment.tasks.labels.generate_shipping_label",
                                            "args": [x.shipment], "kwargs": {}, "retries": x.attempt}},
            log=lambda x: f"Carrier {x.carrier} timed out for shipment {x.shipment}, retry {x.attempt}/5"),

        Issue("carrier_429_worker", JOBS, lambda x: [
            py("requests.exceptions.HTTPError",
               f"429 Client Error: Too Many Requests for url: https://api.{x.carrier}.example/v2/labels",
               [label_status, py_lib("requests/models.py", "raise_for_status", 1024,
                                     "raise HTTPError(http_error_msg, response=self)")]),
        ], during(s.carrier_degraded, 73, shoppers), "task_label", trace_keep=1.0, stage="carrier", span_status="resource_exhausted",
            anonymous=1.0, staging=0, tags=lambda x: {"carrier": x.carrier, "celery.task": "generate_shipping_label"},
            log=lambda x: f"Carrier {x.carrier} rate limited label request for shipment {x.shipment}"),

        Issue("label_keyerror", JOBS, lambda x: [
            py("builtins.KeyError", "'tracking_number'", [label_json]),
        ], chronic(9, curve=steady, since=deployed(JOBS, "3.9.0")), "task_label", anonymous=1.0,
            tags=lambda x: {"carrier": "postnl", "celery.task": "generate_shipping_label"},
            extra=lambda x: {"celery-job": {"task_name": "fulfillment.tasks.labels.generate_shipping_label",
                                            "args": [x.shipment], "kwargs": {}, "retries": 0}}),

        Issue("s3_slowdown", JOBS, lambda x: [
            py("botocore.exceptions.ClientError",
               "An error occurred (SlowDown) when calling the PutObject operation (reached max retries: 4): "
               "Please reduce your request rate.",
               [label_s3, py_lib("botocore/client.py", "_api_call", 569, "return self._make_api_call(operation_name, kwargs)"),
                py_lib("botocore/client.py", "_make_api_call", 1023, "raise error_class(parsed_response, operation_name)")]),
        ], during(s.autumn_sale, 2.4, shoppers), "task_label", anonymous=1.0, staging=0, resolved=True,
            tags=lambda x: {"celery.task": "generate_shipping_label"}),

        Issue("deadlock", JOBS, lambda x: [
            py("psycopg.errors.DeadlockDetected",
               f"deadlock detected\nDETAIL:  Process {R.randint(11000, 39000)} waits for ShareLock on transaction "
               f"{R.randint(8800000, 9900000)}; blocked by process {R.randint(11000, 39000)}.",
               [py_app("fulfillment/tasks/allocation.py", "allocate_order",
                       "level = StockLevel.objects.select_for_update()", {"order_id": "4418820"}),
                py_lib("django/db/models/query.py", "get", 633, "num = len(clone)"),
                py_lib("django/db/backends/utils.py", "_execute", 105, "return self.cursor.execute(sql, params)"),
                py_lib("psycopg/cursor.py", "execute", 732, "raise ex.with_traceback(None)")]),
        ], plus(chronic(4), during(s.autumn_sale, 5, shoppers)), "task_allocate", anonymous=1.0, staging=0,
            tags=lambda x: {"celery.task": "allocate_order"},
            log=lambda x: f"Deadlock while allocating order {x.order} in {x.warehouse}, task will retry"),

        Issue("soft_time_limit", JOBS, lambda x: [
            py("celery.exceptions.SoftTimeLimitExceeded", "SoftTimeLimitExceeded()",
               [py_app("fulfillment/tasks/tracking.py", "sync_tracking_updates",
                       'updates = client.get("/v2/tracking", params={"numbers": chunk.tracking_number}).json()',
                       {"carrier": "'dhl'"}),
                py_lib("billiard/pool.py", "soft_timeout_sighandler", 237, "raise SoftTimeLimitExceeded()")]),
        ], plus(during(s.carrier_degraded, 3.4), chronic(0.7, curve=steady)), "task_tracking", trace_keep=1.0, anonymous=1.0, staging=0,
            tags=lambda x: {"carrier": x.carrier, "celery.task": "sync_tracking_updates"},
            log=lambda x: f"Tracking sync for {x.carrier} exceeded its 240s soft limit"),

        Issue("tracking_keyerror", JOBS, lambda x: [
            py("builtins.TypeError", "'NoneType' object is not subscriptable",
               [py_app("fulfillment/tasks/tracking.py", "sync_tracking_updates", "apply_update(chunk, update)",
                       {"carrier": "'gls'"}),
                py_app("fulfillment/tasks/tracking.py", "apply_update", 'shipment.eta = update["estimated_delivery"]["date"]',
                       {"update": "{'status': 'DELIVERED', 'estimated_delivery': None}"})]),
        ], chronic(11, curve=steady), "task_tracking", anonymous=1.0,
            tags=lambda x: {"carrier": "gls", "celery.task": "sync_tracking_updates"}),

        Issue("csv_value", JOBS, lambda x: [
            py("builtins.ValueError", "invalid literal for int() with base 10: ''",
               [py_app("fulfillment/tasks/stock.py", "reconcile_stock", "apply_row(warehouse, row)",
                       {"warehouse": f"'{x.warehouse}'"}),
                py_app("fulfillment/tasks/stock.py", "apply_row", 'on_hand = int(row["qty_on_hand"])',
                       {"row": f"{{'sku': '{x.sku}', 'qty_on_hand': ''}}"})]),
        ], lambda t: 40.0 if 2.0 <= (t % DAY) / HOUR < 2.05 else 0.0, "task_reconcile", anonymous=1.0, staging=0,
            tags=lambda x: {"celery.task": "reconcile_stock", "warehouse": x.warehouse},
            log=lambda x: f"Skipping WMS export row {x.row}: empty qty_on_hand"),

        Issue("redis_broker", JOBS, lambda x: [
            py("redis.exceptions.ConnectionError", "Error 111 connecting to redis-master.data.svc:6379. Connection refused.",
               [py_app("fulfillment/tasks/allocation.py", "allocate_order",
                       'order = Order.objects.prefetch_related("lines").get(pk=order_id)', {"order_id": "4418820"}),
                py_lib("redis/connection.py", "connect", 357, "raise ConnectionError(self._error_message(e))")]),
        ], during(s.redis_failover, 26), "task_allocate", anonymous=1.0, staging=0, resolved=True,
            tags=lambda x: {"celery.task": "allocate_order"}),
    ]


def web_issues(s):
    product = "src/app/features/catalog/product-detail/product-detail.component.ts"
    payment = "src/app/features/checkout/payment-step/payment-step.component.ts"
    return [
        Issue("variants_undefined", WEB, lambda x: [
            js("TypeError", "Cannot read properties of undefined (reading 'variants')", [
                *ng_cd(),
                app(product, "readonly price = computed(() => this.selectedVariant().price)", "ProductDetailComponent.price"),
                app(product, "return product.variants.find((v) => v.id === chosen) ?? product.variants[0];",
                    "ProductDetailComponent.selectedVariant"),
            ]),
        ], chronic(24, since=deployed(WEB, "4.18.0")), "page_product", http_status=None,
            log=lambda x: "Product view rendered before the product resolved"),

        Issue("chunk_load", WEB, lambda x: [
            js("TypeError", f"Failed to fetch dynamically imported module: https://www.larkspur.example/chunk-{x.chunk}.js", [
                vendor("node_modules/@angular/router/fesm2022/router.mjs", "RouterConfigLoader.loadComponent", 3560),
                app("src/app/app.routes.ts",
                    "import('./features/checkout/checkout.routes').then((m) => m.CHECKOUT_ROUTES)", "loadChildren"),
            ], mechanism="onunhandledrejection"),
        ], after_deploys(WEB, 130), "page_checkout", trace_keep=1.0, stage="load", http_status=None,
            extra=lambda x: {"navigator.onLine": True}),

        Issue("web_http_5xx", WEB, lambda x: [
            js("HttpErrorResponse", "Http failure response for https://api.larkspur.example/api/v2/checkout/submit: "
               + R.choice(("502 Bad Gateway", "503 Service Unavailable", "504 Gateway Timeout")), [
                *rx(),
                app("src/app/core/http/api-error.interceptor.ts", "return throwError(() => error);", "catchError"),
                app(payment, "Sentry.captureException(error);", "PaymentStepComponent.placeOrder.error"),
            ], handled=True, mechanism="generic"),
        ], lambda t: 0.0, "page_checkout", http_status=None, staging=0, resolved=False,
            attachment=lambda x: ("cart-snapshot.json", "application/json",
                                  ('{"cart_id":%d,"lines":[{"sku":"%s","quantity":%d}],"currency":"EUR","total_minor":%d}'
                                   % (x.cart, x.sku, R.randint(1, 3), x.amount)).encode()),
            tags=lambda x: {"checkout.step": "payment"}),

        Issue("delivery_date", WEB, lambda x: [
            js("RangeError", "Invalid time value", [
                *ng_cd(),
                app("src/app/shared/pipes/delivery-estimate.pipe.ts",
                    "return new Intl.DateTimeFormat(this.locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);",
                    "DeliveryEstimatePipe.transform"),
                vendor("native", "DateTimeFormat.format", 1),
            ]),
        ], chronic(38, since=deployed(WEB, "4.17.1")), "page_cart", http_status=None,
            only_devices=("Mobile Safari", "Safari")),

        Issue("quota_exceeded", WEB, lambda x: [
            js("QuotaExceededError", "The quota has been exceeded.", [
                *ng_event(),
                app(product, "this.cart.add({ sku: variant.sku, quantity });", "ProductDetailComponent.addToCart"),
                app("src/app/features/cart/cart.store.ts", "this.storage.save(this.lines());", "CartStore.add"),
                app("src/app/core/storage/local-cart.storage.ts", "localStorage.setItem(KEY, JSON.stringify(lines));",
                    "LocalCartStorage.save"),
            ]),
        ], chronic(13), "page_add_to_cart", http_status=None, only_devices=("Mobile Safari",), anonymous=0.7),

        Issue("expression_changed", WEB, lambda x: [
            js("Error", "NG0100: ExpressionChangedAfterItHasBeenCheckedError: Expression has changed after it was "
               f"checked. Previous value: '0'. Current value: '{R.randint(1, 9)}'.", [
                *ng_cd(),
                vendor("node_modules/@angular/core/fesm2022/core.mjs", "throwErrorIfNoChangesMode", 11698),
                app("src/app/layout/header/mini-cart.component.ts", "this.badge.set(this.cart.itemCount());",
                    "MiniCartComponent.ngAfterViewInit"),
            ]),
        ], chronic(1.2, curve=office_hours), "page_home", trace_keep=1.0, http_status=None, staging=0.92, level="warning"),

        Issue("search_highlight", WEB, lambda x: [
            js("TypeError", "Cannot read properties of null (reading 'title')", [
                *rx(),
                app("src/app/features/search/search-box.component.ts", "hits.map((hit) => hit.highlight.title)",
                    "SearchBoxComponent.constructor.subscribe"),
            ]),
        ], chronic(17, since=deployed(WEB, "4.17.2"), until=deployed(WEB, "4.18.1")), "page_search", http_status=None,
            resolved=True),

        Issue("checkout_timeout", WEB, lambda x: [
            js("TimeoutError", "Timeout has occurred", [
                vendor("node_modules/rxjs/dist/esm/internal/operators/timeout.js", "timeoutErrorFactory", 44),
                *rx(),
                app(payment, "Sentry.captureException(error);", "PaymentStepComponent.placeOrder.error"),
            ], handled=True, mechanism="generic"),
        ], during(s.psp_outage, 18, shoppers), "page_checkout", trace_keep=1.0, http_status=None, staging=0, resolved=True,
            tags=lambda x: {"checkout.step": "payment"}),

        Issue("resize_observer", WEB,
              lambda x: "ResizeObserver loop completed with undelivered notifications.",
              chronic(140), "page_category", level="warning", http_status=None, anonymous=0.6),

        Issue("failed_fetch", WEB, lambda x: [
            js("TypeError", "Failed to fetch", [
                *ng_event(),
                app("src/app/features/cart/cart.store.ts", "this.api.addItem(line).subscribe();", "CartStore.add"),
                vendor("node_modules/@sentry/browser/build/npm/esm/instrument.js", "window.fetch", 312),
            ], mechanism="auto.http.browser.fetch"),
        ], chronic(31), "page_add_to_cart", http_status=None, anonymous=0.5, level="warning",
            only_devices=("Chrome", "Chrome Mobile", "Edge")),

        Issue("consent_structured_clone", WEB, lambda x: [
            js("ReferenceError", "structuredClone is not defined", [
                *ng_event(),
                app("src/app/core/analytics/consent-banner.component.ts",
                    "this.analytics.enable(structuredClone(this.analytics.defaults));", "ConsentBannerComponent.accept"),
            ]),
        ], chronic(5, curve=office_hours, since=midnight() - 1.2 * DAY), "page_home", trace_keep=1.0, http_status=None,
            staging_only=True, staging=1.0, release=RC_RELEASE),
    ]


def build_issues():
    s = STORY
    catalogue = api_issues(s) + payments_issues(s) + worker_issues(s) + web_issues(s)
    # Storefront frames register themselves when rendered, and the source maps built from
    # that registry are uploaded before the first Event exists.
    for issue in catalogue:
        if issue.project is WEB:
            issue.render(values(None))
    return {issue.key: issue for issue in catalogue}
