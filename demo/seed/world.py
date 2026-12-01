"""The fictional company behind the demo data, and the timeline it lived through.

Larkspur is an online plant & garden retailer selling across Europe. Four Outpost
Projects, two Environments, a release train per Project, and a handful of incidents
that every signal (Issues, Logs, Traces, Uptime) agrees on.

Everything is anchored to `init(now)`, so the dataset is always "the last 30 days".
"""

import hashlib
import math
import random
from dataclasses import dataclass
from functools import lru_cache

DAY = 86400.0
HOUR = 3600.0
MINUTE = 60.0

# Ingest clamps anything older than 30 days to received-at (pipeline/Timestamps.java).
WINDOW_DAYS = 29.5

R = random.Random()
NOW = 0.0
SCALE = 1.0
LOG_SCALE = 1.0  # logs alone can be turned up, so a live tail has something to show


def init(now, seed, scale):
    global NOW, SCALE, LOG_SCALE
    NOW = now
    SCALE = LOG_SCALE = scale
    R.seed(seed)


def midnight():
    return NOW - (NOW % DAY)


def ago(days, hour=0, minute=0):
    """A UTC wall-clock time `days` calendar days before today."""
    return midnight() - days * DAY + hour * HOUR + minute * MINUTE


def weekday(t):
    """0 = Monday (the epoch was a Thursday)."""
    return (int(t // DAY) + 3) % 7


def workdays_ago(n, hour=11, minute=0):
    """A deploy-friendly time: n working days back, skipping weekends."""
    day = midnight()
    while n > 0:
        day -= DAY
        if weekday(day) < 5:
            n -= 1
    return day + hour * HOUR + minute * MINUTE


# --- Projects ----------------------------------------------------------------


@dataclass(frozen=True)
class Project:
    id: int
    slug: str
    name: str
    platform: str
    key: str
    created_days_ago: int


def _key(slug):
    return hashlib.md5(("larkspur-" + slug).encode()).hexdigest()


WEB = Project(1, "storefront-web", "Storefront Web", "javascript-angular", _key("web"), 412)
API = Project(2, "commerce-api", "Commerce API", "java-spring-boot", _key("api"), 412)
PAY = Project(3, "payments-service", "Payments Service", "java-spring-boot", _key("pay"), 305)
JOBS = Project(4, "fulfillment-worker", "Fulfillment Worker", "python-celery", _key("jobs"), 188)
PROJECTS = (WEB, API, PAY, JOBS)

PROD = "production"
STAGING = "staging"

SITE = "https://www.larkspur.example"
STAGING_SITE = "https://staging.larkspur.example"
API_HOST = "https://api.larkspur.example"
STAGING_API_HOST = "https://api.staging.larkspur.example"


def site(env):
    return SITE if env == PROD else STAGING_SITE


def api_host(env):
    return API_HOST if env == PROD else STAGING_API_HOST


# --- Release train -----------------------------------------------------------

STAGING_LEAD = 20 * HOUR  # staging gets a build roughly a day before production
ROLLOUT = 12 * MINUTE  # rolling deploy: old and new pods overlap this long
RC_RELEASE = "storefront-web@4.19.0-rc.1"  # staging only, and CI never uploaded its maps


def build_releases():
    """(version, production deploy time), oldest first. The first of each predates the window."""
    return {
        WEB.slug: [
            ("4.16.2", ago(37, 10, 12)),
            ("4.17.0", workdays_ago(17, 10, 40)),
            ("4.17.1", workdays_ago(14, 14, 5)),
            ("4.17.2", workdays_ago(11, 11, 20)),
            ("4.18.0", workdays_ago(7, 10, 15)),
            ("4.18.1", workdays_ago(5, 13, 30)),
            ("4.18.2", workdays_ago(1, 10, 50)),
        ],
        API.slug: [
            ("2.38.4", ago(34, 9, 30)),
            ("2.39.0", workdays_ago(18, 9, 45)),
            ("2.39.1", workdays_ago(15, 16, 20)),
            ("2.40.0", workdays_ago(10, 10, 5)),
            ("2.40.1", workdays_ago(6, 9, 50)),
            ("2.41.0", workdays_ago(3, 10, 30)),
            ("2.41.1", workdays_ago(2, 8, 25)),
        ],
        PAY.slug: [
            ("1.26.3", ago(41, 11, 0)),
            ("1.27.0", workdays_ago(13, 11, 15)),
            ("1.27.1", workdays_ago(4, 9, 15)),
        ],
        JOBS.slug: [
            ("3.8.7", ago(33, 13, 40)),
            ("3.9.0", workdays_ago(12, 13, 10)),
            ("3.9.1", workdays_ago(3, 14, 45)),
        ],
    }


RELEASES = {}


def build_timeline():
    RELEASES.clear()
    RELEASES.update(build_releases())


def deployed(project, version):
    return next(t for v, t in RELEASES[project.slug] if v == version)


def release_at(project, env, t):
    """Which build served this request, with a rolling-deploy overlap around each deploy."""
    if env == STAGING:
        t += STAGING_LEAD
    train = RELEASES[project.slug]
    current = train[0][0]
    for i, (version, at) in enumerate(train):
        if t >= at + ROLLOUT:
            current = version
        elif t >= at and R.random() < (t - at) / ROLLOUT:
            current = version
    return f"{project.slug}@{current}"


def pod(project, release):
    """A stable Kubernetes-style pod name for a build: replicas change on deploy."""
    digest = hashlib.md5(release.encode()).hexdigest()
    return f"{project.slug}-{digest[:9]}-{digest[9:14]}{R.randint(0, 2)}"


# --- Incidents ---------------------------------------------------------------


@dataclass(frozen=True)
class Window:
    start: float
    end: float

    def __contains__(self, t):
        return self.start <= t < self.end


class Story:
    """Everything that went wrong, in one place so every signal agrees on when."""

    def build(self):
        self.redis_failover = Window(ago(22, 14, 8), ago(22, 14, 31))
        self.autumn_sale = Window(ago(10, 16, 0), ago(8, 22, 0))
        self.db_pool = Window(ago(9, 19, 37), ago(9, 20, 24))
        self.psp_outage = Window(ago(6, 18, 52), ago(6, 19, 39))
        self.coupon_bug = Window(deployed(API, "2.41.0"), deployed(API, "2.41.1"))
        # Still burning while the demo runs: the first thing a presenter can click on.
        self.carrier_degraded = Window(NOW - 5.5 * HOUR, NOW + 3 * DAY)


STORY = Story()


def build_story():
    build_timeline()
    STORY.build()


# --- Traffic shape -----------------------------------------------------------


@lru_cache(maxsize=4096)
def _anchor(i, salt):
    return random.Random(i * 7919 + salt).uniform(-1, 1)


def _noise(t, period, salt):
    """Smooth, repeatable noise in [-1, 1]; day-to-day variation without per-call jitter."""
    slot = t / period
    i = math.floor(slot)
    a, b = _anchor(i, salt), _anchor(i + 1, salt)
    f = slot - i
    return a + (b - a) * (3 * f * f - 2 * f * f * f)


def shoppers(t):
    """Demand in [~0.08, ~2.5], 1.0 being an ordinary evening peak.

    European retail: a lunchtime hump, a bigger evening one, quiet nights, Sundays busy.
    """
    h = (t % DAY) / HOUR
    curve = 0.07 + 0.42 * math.exp(-((h - 11.5) ** 2) / 9) + 0.93 * math.exp(-((h - 19.2) ** 2) / 7)
    day = weekday(t)
    curve *= (1.0, 0.96, 0.98, 1.0, 0.88, 1.05, 1.28)[day]
    curve *= 1 + 0.12 * _noise(t, DAY, 11) + 0.08 * _noise(t, 4 * HOUR, 12)
    if t in STORY.autumn_sale:
        # Sharp start (the newsletter goes out), slow decay.
        since = (t - STORY.autumn_sale.start) / HOUR
        curve *= 1 + 1.5 * math.exp(-since / 40) + 0.6
    return max(curve, 0.05)


def office_hours(t):
    """Staging traffic: QA and developers, weekdays only."""
    h = (t % DAY) / HOUR
    if weekday(t) >= 5 or not 7 <= h <= 17:
        return 0.03
    return 0.7 + 0.3 * math.sin((h - 7) / 10 * math.pi)


def steady(t):
    return 1.0


def poisson(mean):
    if mean <= 0:
        return 0
    if mean > 30:
        return max(0, round(R.gauss(mean, math.sqrt(mean))))
    limit, k, p = math.exp(-mean), 0, 1.0
    while True:
        p *= R.random()
        if p <= limit:
            return k
        k += 1


def lognormal(median_ms, sigma=0.45):
    return R.lognormvariate(math.log(median_ms), sigma)


def pick(weighted):
    """Pick from a [(value, weight), ...] list."""
    total = sum(w for _, w in weighted)
    x = R.random() * total
    for value, w in weighted:
        x -= w
        if x <= 0:
            return value
    return weighted[-1][0]


# --- Application Users -------------------------------------------------------

FIRST = """Mila Jonas Lena Felix Clara Noah Ida Emil Marie Paul Sofia Lukas Anna Theo Julia Elias Hanna Oskar
Nora Jan Eva Tom Lea Ben Sara Max Alma Finn Lina Leon Ella David Amelie Niklas Greta Simon Pia Moritz Rosa Tim""".split()
LAST = """Becker Vogel Peters Keller Hoffmann Lang Wolf Brandt Maier Krause Lorenz Winter Frank Berg Hahn Roth Busch
Sommer Vos Jansen Dubois Moreau Laurent Rossi Bianchi Novak Kowalski Larsen Nilsson Lindqvist""".split()
MAIL_HOSTS = ("mail.example", "post.example", "inbox.example", "webmail.example")


@dataclass(frozen=True)
class Shopper:
    id: str
    email: str
    username: str
    ip: str
    locale: str
    country: str


@dataclass(frozen=True)
class Device:
    browser: str
    browser_version: str
    os: str
    os_version: str
    family: str
    agent: str


DEVICES = [
    (Device("Chrome", "131.0.0", "Windows", "10", "Desktop",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"), 30),
    (Device("Mobile Safari", "18.1", "iOS", "18.1", "iPhone",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), 27),
    (Device("Chrome Mobile", "131.0.0", "Android", "14", "Pixel 8",
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"), 17),
    (Device("Safari", "18.1", "Mac OS X", "14.7", "Mac",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15"), 11),
    (Device("Firefox", "132.0", "Windows", "11", "Desktop",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0"), 8),
    (Device("Edge", "131.0.0", "Windows", "11", "Desktop",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"), 7),
]

LOCALES = [("de-DE", "DE", 46), ("de-AT", "AT", 9), ("de-CH", "CH", 6), ("nl-NL", "NL", 14),
           ("fr-FR", "FR", 13), ("en-GB", "GB", 8), ("it-IT", "IT", 4)]

SHOPPERS = []
STAFF = []


def build_people(count=5200):
    SHOPPERS.clear()
    STAFF.clear()
    for i in range(count):
        first, last = R.choice(FIRST), R.choice(LAST)
        locale, country = pick([((l, c), w) for l, c, w in LOCALES])
        SHOPPERS.append(Shopper(
            id=f"usr_{R.getrandbits(40):010x}",
            email=f"{first}.{last}{R.randint(1, 99)}@{R.choice(MAIL_HOSTS)}".lower(),
            username=f"{first.lower()}{R.randint(10, 9999)}",
            ip=f"{R.choice((31, 46, 77, 84, 87, 89, 91, 93, 109, 176, 178, 188, 212, 217))}."
               f"{R.randint(0, 255)}.{R.randint(0, 255)}.{R.randint(1, 254)}",
            locale=locale, country=country))
    for name in ("qa.bot", "lena.qa", "tom.dev", "noah.dev"):
        STAFF.append(Shopper(f"staff_{name}", f"{name}@larkspur.example", name, f"10.20.0.{R.randint(2, 200)}", "de-DE", "DE"))


def shopper(env):
    """Popularity is skewed: some customers come back a lot, most show up once."""
    if env == STAGING:
        return R.choice(STAFF)
    index = min(int(R.paretovariate(1.05)) - 1 + R.randrange(len(SHOPPERS)) // 3, len(SHOPPERS) - 1)
    return SHOPPERS[index]


def anon_of(user):
    """A guest session: only the IP identifies them, which is what the SDK then sends."""
    return Shopper("", "", "", user.ip, user.locale, user.country)


# --- Catalogue ---------------------------------------------------------------

SLUGS = """monstera-deliciosa-xl olive-tree-120cm lavender-munstead-p9 hydrangea-annabelle japanese-maple-bloodgood
fiddle-leaf-fig-90cm terracotta-pot-32cm raised-bed-cedar-120 secateurs-felco-2 compost-bio-40l
boxwood-ball-30cm rose-gertrude-jekyll snake-plant-laurentii watering-can-brass-5l tulip-bulbs-mix-50
apple-tree-elstar peat-free-potting-mix-25l garden-kneeler-oak fern-boston-p14 clematis-nelly-moser""".split()
CATEGORIES = "indoor-plants outdoor-plants fruit-trees pots-planters tools soil-fertiliser bulbs-seeds gifts".split()
SEARCHES = ("monstera", "olive tree", "lavendel", "potting soil", "secateurs", "tulpen", "terracotta", "rose",
            "raised bed", "bonsai", "hortensie", "pots 30cm", "christmas tree", "apfelbaum")
WAREHOUSES = ("WH-LEJ-1", "WH-RTM-2", "WH-VIE-1")
CARRIERS = ("dhl", "postnl", "dpd", "gls")
PAY_METHODS = (("card", 52), ("paypal", 24), ("klarna", 14), ("ideal", 7), ("sepa_debit", 3))
CURRENCIES = (("EUR", 88), ("GBP", 8), ("CHF", 4))


def order_id():
    return f"LSP-{R.randint(4100000, 4899999)}"


def sku():
    return f"SKU-{R.randint(10000, 19999)}"
