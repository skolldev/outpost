/**
 * Read the built page at three widths and save full-page screenshots, so the
 * layout can be reviewed without a browser. Not part of the site build.
 *
 *   pnpm preview --port 4321 &
 *   node scripts/review.mjs
 */
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, ".review");
const URL_ = process.env.SITE_URL ?? "http://localhost:4321/";

const WIDTHS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
];

const browser = await chromium.launch();
await mkdir(OUT, { recursive: true });

for (const scheme of ["light", "dark"]) {
  for (const { name, width, height } of WIDTHS) {
    const context = await browser.newContext({
      viewport: { width, height },
      colorScheme: scheme,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto(URL_, { waitUntil: "networkidle" });
    // Force every lazy image to decode before the full-page shot.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);

    await page.screenshot({
      path: join(OUT, `${scheme}-${name}.png`),
      fullPage: true,
    });
    const height_ = await page.evaluate(() => document.body.scrollHeight);
    console.log(
      `${scheme}/${name}: ${height_}px${errors.length ? ` - errors: ${errors.join(" | ")}` : ""}`,
    );
    await context.close();
  }
}

await browser.close();
