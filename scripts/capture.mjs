import { spawn } from "node:child_process";
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { chromium } from "playwright";
import { seed } from "./seed.mjs";
import {
  ADMIN,
  BASE_URL,
  DB_PATH,
  EVIDENCE_DIR,
  PORT,
  THEMES,
  WIDTHS,
  serverEnv,
} from "./verify-config.mjs";

/**
 * One command that produces the evidence a perception score is allowed to cite.
 *
 * It seeds a disposable database, builds, starts the real production server on
 * its own port, drives the three-screen first run in Chromium, and writes four
 * combinations of the empty state plus a keyboard report. Any failed assertion
 * exits non-zero: screenshots without assertions are pictures, not evidence.
 */

const nextBin = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
// Evidence should say whether it describes a committed tree or a working copy.
const dirty = execSync("git status --porcelain").toString().trim().length > 0;
const results = [];
let token = "";

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}\n`);
}

function runNode(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${args[1]} exited ${code}`))));
  });
}

async function waitForHealth(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE_URL}/api/health`);
      if (response.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const seedResult = seed();
mkdirSync(EVIDENCE_DIR, { recursive: true });
process.stdout.write(`seeded ${seedResult.dbPath} (${seedResult.tables} tables, ${seedResult.users} users)\n`);

if (!process.argv.includes("--no-build")) {
  process.stdout.write("building…\n");
  await runNode([nextBin, "build"], serverEnv());
}

// Run the artifact that actually ships. `next start` warns against a standalone
// build, and testing the container's server.js is the point of the exercise.
const standaloneDir = join(process.cwd(), ".next", "standalone");
cpSync(join(process.cwd(), ".next", "static"), join(standaloneDir, ".next", "static"), {
  recursive: true,
});
cpSync(join(process.cwd(), "public"), join(standaloneDir, "public"), { recursive: true });

const server = spawn(process.execPath, [join(standaloneDir, "server.js")], {
  env: { ...serverEnv(), HOSTNAME: "127.0.0.1" },
  cwd: standaloneDir,
  stdio: ["ignore", "pipe", "pipe"],
});

let serverOut = "";
server.stdout.on("data", (chunk) => {
  const text = chunk.toString();
  serverOut += text;
  process.stdout.write(`[server] ${text}`);
});
server.stderr.on("data", (chunk) => {
  const text = chunk.toString();
  serverOut += text;
  process.stderr.write(`[server] ${text}`);
});

const browser = await chromium.launch();
let exitCode = 0;

try {
  check("server is ready", await waitForHealth());

  // The token is whatever the server printed on boot: it rotates every start, so
  // reading the banner is the only honest way to get it.
  const match = serverOut.match(/^\s+([a-f0-9]{64})\s*$/m);
  token = match?.[1] ?? "";
  check("setup token printed to the server log", token.length === 64, `${token.length} chars`);

  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const url = message.location()?.url ?? "";
    // The run deliberately requests /setup after setup to prove it 404s; that
    // one error is the assertion passing, not a defect.
    if (url.includes("/setup") && message.text().includes("404")) return;
    consoleErrors.push(`${message.text()} (${url})`);
  });

  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  check("/ while unconfigured redirects to /setup", page.url().endsWith("/setup"), page.url().replace(BASE_URL, ""));
  await page.screenshot({ path: join(EVIDENCE_DIR, "setup-375-dark.png"), fullPage: true });

  // A wrong token must not cost the reader what they typed.
  await page.fill("#token", "0".repeat(64));
  await page.fill("#name", ADMIN.name);
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", ADMIN.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('p[role="alert"]', { timeout: 20_000 });
  const kept = {
    name: await page.inputValue("#name"),
    email: await page.inputValue("#email"),
    token: (await page.inputValue("#token")).length,
    password: (await page.inputValue("#password")).length,
  };
  check("wrong token is rejected with a message", true, (await page.textContent('p[role="alert"]'))?.trim());
  check(
    "a failed submit keeps what was typed and never echoes the password",
    kept.name === ADMIN.name && kept.email === ADMIN.email && kept.password === 0,
    JSON.stringify(kept),
  );

  await page.fill("#token", token);
  await page.fill("#password", ADMIN.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('h1:has-text("Setup complete")', { timeout: 30_000 });
  check("the correct token completes setup", true);

  const afterSetup = await page.goto(`${BASE_URL}/setup`);
  check("/setup is closed once an admin exists", afterSetup?.status() === 404, `status ${afterSetup?.status()}`);

  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", ADMIN.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('h1:has-text("What are we watching next?")', { timeout: 30_000 });
  check("sign-in reaches the shelf", true);

  const skeleton = await page.evaluate(() => ({
    progressbar: document.querySelectorAll('[role="progressbar"]').length,
    pulse: document.querySelectorAll(".animate-pulse").length,
  }));
  check("no spinner or skeleton in front of the empty state", skeleton.progressbar === 0 && skeleton.pulse === 0);

  // The four declared combinations, produced from one recorded command.
  const shots = [];
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(120);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      check(
        `no horizontal overflow at ${width} ${theme}`,
        overflow.scrollWidth <= overflow.innerWidth + 1,
        `${overflow.scrollWidth} <= ${overflow.innerWidth}`,
      );

      const name = `empty-${width}-${theme}.png`;
      await page.screenshot({ path: join(EVIDENCE_DIR, name), fullPage: true });
      shots.push(name);
    }
  }

  // Identity has to survive at 375, where the header is tightest.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  const identity = await page.evaluate(() => {
    const node = document.querySelector("header span[title]");
    if (!node) return null;
    const box = node.getBoundingClientRect();
    const signOut = [...document.querySelectorAll("header button")].find((b) =>
      b.textContent?.includes("Sign out"),
    );
    const signOutBox = signOut?.getBoundingClientRect();
    return {
      width: Math.round(box.width),
      height: Math.round(box.height),
      pastRight: Math.round((signOutBox?.right ?? 9999) - window.innerWidth),
      name: node.textContent,
    };
  });
  check(
    "the signed-in name is visible and sign-out is on screen at 375",
    Boolean(identity && identity.width > 0 && identity.height > 0 && identity.pastRight <= 0),
    JSON.stringify(identity),
  );

  // Pending state: hold the navigation so the busy state is observable.
  await page.route(/\?q=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await page.fill("#q", "alien");
  // The header's Sign-out button is also type=submit, and it comes first in the
  // DOM, so the search submit has to be scoped to its own form.
  const searchSubmit = 'form[role="search"] button[type="submit"]';
  await page.click(searchSubmit);
  const busy = await page
    .waitForSelector('#q[aria-busy="true"]', { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  const busyLabel = await page.textContent(searchSubmit);
  await page.screenshot({ path: join(EVIDENCE_DIR, "search-pending-375-dark.png"), fullPage: true });
  check("the search reports a busy state while it runs", busy, busyLabel?.trim());

  await page.unroute(/\?q=/);
  await page.waitForSelector("text=Nothing matches", { timeout: 20_000 });
  const zeroResult = await page.evaluate(() => ({
    line: document.querySelector("main")?.textContent?.includes("Nothing matches"),
    clear: Boolean([...document.querySelectorAll("main a")].find((a) => a.textContent?.includes("Clear the search"))),
    busy: document.querySelector("#q")?.getAttribute("aria-busy") ?? null,
  }));
  check(
    "a search with no results offers a way back",
    zeroResult.line === true && zeroResult.clear === true && zeroResult.busy === null,
  );

  // Keyboard pass: every stop must show a ring, in reading order.
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.body.focus());
  const stops = [];
  for (let index = 0; index < 8; index += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const node = document.activeElement;
      if (!node || node === document.body) return null;
      const style = getComputedStyle(node);
      return {
        tag: node.tagName.toLowerCase(),
        label:
          node.getAttribute("aria-label") ??
          node.getAttribute("title") ??
          // An sr-only <label> is the accessible name; reading only textContent
          // reported the search field as unlabelled when it is not.
          (node.labels && node.labels[0] && node.labels[0].textContent.trim()) ??
          (node.textContent ?? "").trim().slice(0, 40),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    });
    if (!stop) break;
    if (!stops.some((s) => s.tag === stop.tag && s.label === stop.label)) stops.push(stop);
  }
  const ringed = stops.filter((s) => s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0);
  check(
    "every keyboard stop shows a focus ring",
    stops.length >= 3 && ringed.length === stops.length,
    `${ringed.length}/${stops.length}`,
  );

  writeFileSync(
    join(EVIDENCE_DIR, "keyboard.md"),
    [
      "# Keyboard pass",
      "",
      "Generated by `npm run capture`. Tab order from the top of the empty state at 375.",
      "",
      "| # | Element | Label | Outline |",
      "| --- | --- | --- | --- |",
      ...stops.map((s, i) => `| ${i + 1} | \`${s.tag}\` | ${s.label || "(none)"} | ${s.outlineWidth} ${s.outlineStyle} |`),
      "",
      `Every stop shows a ring: **${ringed.length === stops.length ? "yes" : "no"}**.`,
      "",
    ].join("\n"),
  );

  check(
    "no console errors on the normal path",
    consoleErrors.length === 0,
    consoleErrors.slice(0, 2).join(" | "),
  );

  writeFileSync(
    join(EVIDENCE_DIR, "capture.md"),
    [
      "# Capture report",
      "",
      `- Commit: \`${execSync("git rev-parse --short HEAD").toString().trim()}\`${dirty ? " + uncommitted changes" : ""}`,
      `- Command: \`npm run capture\` (seam \`verify.capture\`)`,
      `- Database: \`${relative(process.cwd(), DB_PATH).split("\\").join("/")}\` (disposable, seeded by \`npm run seed\`)`,
      `- Server: the real production build on ${BASE_URL}, verify-only secrets`,
      "",
      "## Screenshots",
      "",
      ...shots.map((name) => `- \`${name}\``),
      "- `setup-375-dark.png`",
      "- `search-pending-375-dark.png`",
      "",
      "## Assertions",
      "",
      "| Result | Assertion | Detail |",
      "| --- | --- | --- |",
      ...results.map((r) => `| ${r.ok ? "PASS" : "FAIL"} | ${r.name} | ${r.detail.replace(/\|/g, "\\|")} |`),
      "",
    ].join("\n"),
  );
} catch (error) {
  exitCode = 1;
  process.stderr.write(`\ncapture failed: ${error instanceof Error ? error.message : error}\n`);
} finally {
  await browser.close();
  server.kill();
}

const failed = results.filter((r) => !r.ok);
process.stdout.write(
  `\n${results.length - failed.length}/${results.length} assertions passed\n`,
);
if (failed.length > 0) {
  writeFileSync(
    join(EVIDENCE_DIR, "capture.md"),
    `# Capture report — FAILED\n\nRun failed; the screenshots in this directory are not evidence.\n\n` +
      failed.map((r) => `- ${r.name}${r.detail ? ` — ${r.detail}` : ""}`).join("\n") +
      "\n",
  );
  process.exit(1);
}
process.exit(exitCode);