import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { chromium } from "playwright";

/**
 * The live half of the shelf evidence: a running Requester, a TMDB credential,
 * and a wall that really came from TMDB rather than from `SHELF_FIXTURES`.
 *
 * Not part of `verify.capture`. That harness deliberately starts unconfigured —
 * it asserts the `/setup` redirect and photographs the empty state before it
 * seeds fixtures — so a live credential would break its first assertion. This
 * script therefore assumes the opposite starting point: a throwaway instance
 * whose database has no admin and no TMDB key, and it walks the real first-run
 * path itself.
 *
 *   node scripts/live-tmdb.mjs \
 *     --base http://localhost:3010 \
 *     --secret-file <file containing a v4 token or v3 key> \
 *     --logs-file <output of `docker logs <container>`> \
 *     --password-out <where to write the generated admin password>
 *
 * Prerequisites: a built image, a disposable data directory, and compose run on
 * the base port (see docs/evidence/live-tmdb.md). The setup token rotates on
 * every boot, so it is read from the log the server actually printed, exactly as
 * an operator reads it.
 *
 * Prints neither the credential nor the setup token; the generated admin
 * password goes to `--password-out` so a rerun against the same database can
 * sign in.
 */

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`--${name} needs a value`);
  return value;
}

const base = arg("base", "http://localhost:3010").replace(/\/$/, "");
const outDir = arg("out-dir", "docs/evidence");
const runLogPath = arg("run-log", join(outDir, "live-tmdb-run.json"));
const secretFile = arg("secret-file");
const logsFile = arg("logs-file");
const passwordOut = arg("password-out");
if (!secretFile || !logsFile || !passwordOut) {
  throw new Error("required: --secret-file, --logs-file, --password-out");
}

const secret = readFileSync(secretFile, "utf8").trim();
const logs = readFileSync(logsFile, "utf8");
const token = logs.match(/^\s*([0-9a-f]{64})\s*$/m)?.[1];
if (!token) throw new Error("setup token not found in the boot log");

const admin = {
  name: "Live Evidence",
  email: "live@requester.test",
  password: `${randomBytes(18).toString("base64url")}aA1!`,
};
writeFileSync(passwordOut, admin.password);

// scripts/seed.mjs:52 — the fixture wall the capture harness writes.
const FIXTURES = new Set([
  "Spider-Man: No Way Home",
  "Encanto",
  "Dune",
  "Raya and the Last Dragon",
  "Zack Snyder's Justice League",
  "Tom & Jerry",
  "Monster Hunter",
  "Wonder Woman 1984",
  "Thor: Ragnarok",
  "Venom: Let There Be Carnage",
  "The Matrix Resurrections",
  "Shang-Chi and the Legend of the Ten Rings",
  "Free Guy",
  "Red Notice",
  "Joker",
]);

const run = {
  startedAt: new Date().toISOString(),
  base,
  checks: [],
};
const check = (name, ok, detail = "") => run.checks.push({ name, ok, detail });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 375, height: 812 } });

await page.goto(`${base}/`, { waitUntil: "networkidle" });
check("/ while unconfigured redirects to /setup", page.url().endsWith("/setup"), page.url().replace(base, ""));

await page.fill("#token", token);
await page.fill("#name", admin.name);
await page.fill("#email", admin.email);
await page.fill("#password", admin.password);
await page.click('button[type="submit"]');
await page.waitForSelector('h1:has-text("What are we watching next?")', { timeout: 30000 });
check("setup signs the new admin in and lands on the shelf", page.url() === `${base}/`, page.url().replace(base, ""));

const bornEmpty = await page.evaluate(() => ({
  posters: document.querySelectorAll("[data-poster-image]").length,
  says: document.body.innerText.includes("connect TMDB"),
}));
check("a fresh container shelf is empty before a key exists", bornEmpty.posters === 0 && bornEmpty.says, `${bornEmpty.posters} posters`);

await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
await page.fill("#tmdb-secret", secret);
await page.getByRole("button", { name: "Save TMDB key" }).click();

// Wait for the sentence the action returns, never for the existence of a
// [role=status] node: an idle /settings has none (measured), the sentence lands
// about 125 ms later, and a transient empty node can be matched first — which
// navigates before the credential is committed.
await page.getByText("Saved. The next shelf load uses the new key.").waitFor({ timeout: 30000 });
check("the key saves through the Settings action", true);

await page.getByText(`••••${secret.slice(-4)}`).waitFor({ timeout: 30000 });
const settingsText = await page.evaluate(() => document.body.innerText);
check("the key comes back masked to its last four", settingsText.includes(`••••${secret.slice(-4)}`));
check("the plaintext key is nowhere on the Settings page", !settingsText.includes(secret));
check("the credential shape was detected, not guessed", /v4 read access token|v3 API key/.test(settingsText));

await page.setViewportSize({ width: 900, height: 1000 });
await page.screenshot({ path: join(outDir, "settings-live-900-dark.png"), fullPage: true });

await page.setViewportSize({ width: 375, height: 812 });
await page.goto(`${base}/`, { waitUntil: "networkidle" });
await page.waitForFunction(
  () => {
    const images = Array.from(document.querySelectorAll("[data-poster-image]"));
    return images.length >= 12 && images.every((img) => img.complete && img.naturalWidth > 0);
  },
  undefined,
  { timeout: 60000 },
);

// Read the cards, not the page text: a card is the only honest source for
// "which poster carries which title", and a text filter cannot say that.
run.wall = await page.evaluate(() =>
  Array.from(document.querySelectorAll("[data-poster-image]")).map((img) => {
    const card = img.closest("li");
    const box = img.parentElement.getBoundingClientRect();
    return {
      title: card?.querySelector("h2")?.textContent?.trim() ?? "",
      meta: card?.querySelector("p")?.textContent?.trim() ?? "",
      loaded: img.naturalWidth > 0,
      path: new URL(img.currentSrc || img.src, location.href).pathname,
      aspect: Number((box.width / box.height).toFixed(3)),
    };
  }),
);
const wall = run.wall;
const titles = wall.map((card) => card.title).filter(Boolean);
const fixtureHits = titles.filter((title) => FIXTURES.has(title));

check("the wall shows at least 12 posters", wall.length >= 12, `${wall.length} posters`);
check(
  "every poster loaded through the app's proxy",
  wall.every((card) => card.loaded && card.path.startsWith("/api/img/")),
  `${wall.filter((card) => card.loaded).length}/${wall.length}`,
);
check(
  "every poster sits in a 2:3 box",
  wall.every((card) => Math.abs(card.aspect - 2 / 3) < 0.01),
  `${wall.length} boxes`,
);
check("the shelf names its source in copy", await page.getByText("Popular on TMDB this week.").count() === 1);
check(
  "none of the titles come from the capture fixtures",
  fixtureHits.length === 0 && titles.length === wall.length,
  `${titles.length} titles, ${fixtureHits.length} fixtures`,
);
run.titles = titles;

await page.screenshot({ path: join(outDir, "shelf-live-375-dark.png"), fullPage: true });
await page.setViewportSize({ width: 900, height: 1000 });
await page.screenshot({ path: join(outDir, "shelf-live-900-dark.png"), fullPage: true });

run.finishedAt = new Date().toISOString();
run.passed = run.checks.filter((c) => c.ok).length;
run.total = run.checks.length;
run.ok = run.passed === run.total;
writeFileSync(runLogPath, `${JSON.stringify(run, null, 2)}\n`);

console.log(JSON.stringify({ passed: run.passed, total: run.total, titles: titles.length, runLog: runLogPath }, null, 2));
for (const c of run.checks) if (!c.ok) console.log(`FAIL ${c.name} ${c.detail}`);
await browser.close();
if (!run.ok) process.exit(1);