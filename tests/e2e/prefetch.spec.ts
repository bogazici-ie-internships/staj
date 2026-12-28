// Hover prefetch (astro.config `prefetch`): the next page's HTML only. Never a file, never the portal.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { PORTAL, SITE, open } from "./helpers";

test("hovering a page link fetches that page only; no portal request", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const seen: string[] = [];
  page.on("request", (r) => seen.push(r.url()));
  await open(page, "surec/");
  seen.length = 0;
  await page.locator(".hdr__cta").hover();
  await page.clock.runFor(200);   // Astro waits 80 ms before fetching
  await expect(page.locator('head link[rel="prefetch"][href$="/staj/teslim/"]')).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  expect(seen.map((u) => new URL(u).pathname)).toEqual(["/staj/teslim/"]);
  expect(seen.filter((u) => u.startsWith(PORTAL))).toEqual([]);
});

test("hovering a file link fetches nothing", async ({ page }) => {
  await open(page, "formlar/");
  await page.locator(".tbl__dl").first().hover();
  await page.clock.runFor(200);
  await expect(page.locator('head link[rel="prefetch"]')).toHaveCount(0);
});

test("every built link to a file opts out of prefetch", () => {
  const missing: string[] = [];
  for (const file of readdirSync(SITE, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html"))) {
    for (const [tag] of readFileSync(join(SITE, file), "utf8").matchAll(/<a\b[^>]*\shref="\/staj\/[^"?#]*\.\w+[^"]*"[^>]*>/g)) {
      if (!tag.includes('data-astro-prefetch="false"')) missing.push(`${file}: ${tag}`);
    }
  }
  expect(missing).toEqual([]);
});
