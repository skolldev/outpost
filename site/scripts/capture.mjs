/**
 * Capture product screenshots from a running Outpost installation filled by
 * the demo seeder (a fictional plant shop, "Larkspur").
 *
 * Prerequisites, in the repo root:
 *
 *   docker compose up -d
 *   python3 demo/seed/seed.py --live    # leave it running while capturing
 *   # → UI at http://localhost:8080  ·  admin@local / change-me
 *
 * Then:  pnpm capture            (or SHOTS=issues,logs pnpm capture)
 *
 * `--live` matters: without it "last seen" ages and the carrier outage that is
 * happening "right now" drifts into the past.
 *
 * Point OUTPOST_URL at an `ng serve` dev server instead if you are running the
 * backend natively. The app follows the OS colour scheme until a user picks a
 * theme, so emulating `prefers-color-scheme` is enough to get dark mode.
 */
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src/assets/screens");

const BASE = process.env.OUTPOST_URL ?? "http://localhost:8080";
const EMAIL = process.env.OUTPOST_EMAIL ?? "admin@local";
const PASSWORD = process.env.OUTPOST_PASSWORD ?? "change-me";

/**
 * Entities picked for visual quality. Database ids are not stable across
 * re-seeds, so each one is found by what it is.
 *
 * - Issue: `TypeError: Cannot read properties of undefined (reading 'variants')`
 *   from storefront-web, symbolicated from a minified bundle back to
 *   TypeScript with source context.
 * - Trace: a failed checkout behind `ApiConnectionException` (the payment
 *   provider outage), spanning storefront-web → commerce-api →
 *   payments-service with the errors pinned to their spans.
 * - Performance: `GET /api/v2/search`, whose p95 steps up after
 *   commerce-api@2.40.0 and stays up.
 * - Uptime monitor: the carrier gateway that is down right now.
 */
const ISSUE_TITLE = "reading 'variants'";
const TRACE_ISSUE_TITLE = "ApiConnectionException";
const MONITOR_HOST = "carriers.larkspur.example";

async function openIssue(page, title) {
  await page.goto(`${BASE}/issues?range=30d`, { waitUntil: "domcontentloaded" });
  await page.getByText(title).first().click({ timeout: 15_000 });
  await page.waitForURL(/\/issues\/\d+/);
  return new URL(page.url()).pathname;
}

async function resolvePaths(page) {
  const issue = await openIssue(page, ISSUE_TITLE);

  await openIssue(page, TRACE_ISSUE_TITLE);
  const trace = await page
    .getByRole("link", { name: /view trace/i })
    .first()
    .getAttribute("href", { timeout: 15_000 });

  await page.goto(`${BASE}/uptime`, { waitUntil: "domcontentloaded" });
  const monitor = await page
    .getByRole("link", { name: MONITOR_HOST })
    .first()
    .getAttribute("href", { timeout: 15_000 });

  console.log(`  issue ${issue} · trace ${trace} · monitor ${monitor}`);
  return { issue, trace, monitor };
}

/**
 * `after` runs once the page has settled, for state the URL can't express.
 * Heights are per-shot: a short table in a 1000px frame is mostly empty space.
 */
const shots = ({ issue, trace, monitor }) => [
  { name: "issues", path: "/issues", wait: "table tbody tr", height: 620 },
  {
    name: "issue-detail",
    path: issue,
    wait: "text=Stacktrace",
    // "Show vendor frames" defaults to ON, which buries the in_app frames
    // under Angular and zone.js internals. Unchecking it is a real UI state
    // and shows what the feature is for.
    async after(page) {
      const vendor = page.getByRole("checkbox", { name: "Show vendor frames" });
      if (await vendor.isChecked()) await vendor.click();
      await page.waitForTimeout(400);
    },
    height: 900,
  },
  { name: "logs", path: "/logs", wait: "table tbody tr", height: 800 },
  // 12 span rows; the "Hide resource spans" toggle only renders when a trace has some.
  { name: "trace-detail", path: trace, wait: 'text="POST /v1/charges"', height: 700 },
  {
    name: "performance",
    path:
      "/performance/group?group_project=2&name=GET%20%2Fapi%2Fv2%2Fsearch&op=http.server&range=30d",
    wait: "text=Duration over time",
    // 30 days, because the 14-day default starts after the step. It brings a
    // "statistics are capped at 30 days" banner; the frame ends under the chart.
    height: 640,
  },
  {
    name: "releases",
    path: "/releases",
    // Releases is page-local: it renders an empty state until a project is
    // picked in its own selector, and the choice is not in the URL. The
    // spartan select is a button[role=combobox] with items in a CDK portal.
    async after(page) {
      // Two comboboxes on this page: the global time range, then the
      // page-local project selector. Take the last one.
      await page.locator("button[role=combobox]").last().click();
      await page.waitForTimeout(600);
      await page
        .locator("hlm-select-item, [role=option]")
        .filter({ hasText: "Storefront Web" })
        .first()
        .click();
      await page.waitForTimeout(1800);
      // The newest row is a staging RC whose maps were never uploaded; the
      // latest production release has its artifact bundle.
      await page.locator("tbody tr", { hasText: "storefront-web@4.18.2" }).first().click();
      await page.waitForTimeout(900);
    },
    height: 620,
  },
  { name: "uptime-monitor", path: monitor, wait: "text=Incidents", height: 680 },
];

/** Let sparklines, waterfall bars and SSE-driven rows settle before capturing. */
async function settle(page, wait) {
  await page.waitForLoadState("networkidle").catch(() => {});
  if (wait) {
    await page.waitForSelector(wait, { timeout: 15_000 }).catch(() => {
      console.warn(`  ! selector never appeared: ${wait}`);
    });
  }
  await page.waitForTimeout(1200);
}

const run = async () => {
  await mkdir(OUT, { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    // Freeze animations so repeat runs produce identical frames.
    reducedMotion: "reduce",
  });
  const page = await context.newPage();

  // ---- Sign in once; the session cookie carries across every navigation. ----
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill("input[type=email]", EMAIL);
  await page.fill("input[type=password]", PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 20_000 }),
    page.click("button[type=submit]"),
  ]);
  console.log("signed in");

  const only = process.env.SHOTS?.split(",");
  for (const shot of shots(await resolvePaths(page))) {
    if (only && !only.includes(shot.name)) continue;
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 1600, height: shot.height ?? 1000 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${BASE}${shot.path}`, { waitUntil: "domcontentloaded" });

      await settle(page, shot.wait);
      if (shot.after) await shot.after(page);

      const file = join(OUT, `${shot.name}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log(`  ✓ ${shot.name}-${theme}.png`);
    }
  }

  await browser.close();
  console.log(`\ndone → ${OUT}`);
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
