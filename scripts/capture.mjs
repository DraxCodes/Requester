import { spawn } from "node:child_process";
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { chromium } from "playwright";
import { seed, seedShelf } from "./seed.mjs";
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
 * its own port, drives the three-screen first run in Chromium, and writes both
 * the empty state and a poster wall at 375 and 900 in both themes, plus a
 * keyboard report. Any failed assertion exits non-zero: screenshots without
 * assertions are pictures, not evidence.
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

/** The four declared combinations of one screen, produced from one recorded command. */
async function captureMatrix(page, prefix, label, path = "/") {
  const names = [];
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      check(
        `no horizontal overflow ${label} at ${width} ${theme}`,
        overflow.scrollWidth <= overflow.innerWidth + 1,
        `${overflow.scrollWidth} <= ${overflow.innerWidth}`,
      );

      const name = `${prefix}-${width}-${theme}.png`;
      await page.screenshot({ path: join(EVIDENCE_DIR, name), fullPage: true });
      names.push(name);
    }
  }
  return names;
}

/**
 * Tab through one screen from the top and record every stop until focus wraps.
 *
 * Stops are recognised by identity, not by tag and label: a settings page has two
 * `Name` fields and two `Save` buttons, and an earlier version deduplicated by
 * tag+label, silently dropping every Sonarr control while the report still read
 * "every stop shows a ring". Each visited element is marked, so a repeat is known
 * to be a wrap rather than a second control that happens to be labelled the same.
 *
 * The ring is read from the computed outline rather than from the CSS source, so
 * a rule that is present but overridden still reports "no ring".
 */
async function keyboardPass(page, path, max = 40) {
  await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.body.focus();
    for (const node of document.querySelectorAll("[data-kb-pass]")) node.removeAttribute("data-kb-pass");
  });
  const stops = [];

  for (let index = 0; index < max; index += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate((position) => {
      const node = document.activeElement;
      if (!node || node === document.body) return null;
      if (node.hasAttribute("data-kb-pass")) return { wrapped: true };

      node.setAttribute("data-kb-pass", String(position));
      const style = getComputedStyle(node);
      const form = node.closest("form");
      const type = form?.querySelector('input[name="type"]')?.value;
      return {
        wrapped: false,
        tag: node.tagName.toLowerCase(),
        // Which part of the page, so two identical field groups stay distinguishable.
        context: type ?? form?.getAttribute("role") ?? (form ? "form" : "page"),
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
    }, index);

    if (!stop || stop.wrapped) break;
    stops.push(stop);
  }

  return stops;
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

  // The first screen of the install gets the same width/theme matrix as every
  // other surface: it is the one a new operator sees before anything works.
  const setupShots = await captureMatrix(page, "setup", "on setup", "/setup");

  // A wrong token must not cost the reader what they typed.
  await page.setViewportSize({ width: 375, height: 812 });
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
  await page.waitForSelector('h1:has-text("What are we watching next?")', { timeout: 30_000 });
  const firstRun = await page.evaluate(() => {
    const node = document.querySelector("header span[title]");
    return {
      url: location.pathname,
      name: node?.getAttribute("title") ?? "",
      visible: (node?.textContent ?? "").trim(),
    };
  });
  check(
    "setup signs the admin in and lands on the shelf, no second sign-in",
    firstRun.url === "/" && firstRun.name === ADMIN.name && firstRun.visible.length > 0,
    `${firstRun.url} as ${firstRun.name}`,
  );

  // The one-time card is not in the flow any more, but it must still render for a
  // browser holding the URL: a silent 404 mid-install looks broken.
  await page.setViewportSize({ width: 375, height: 812 });
  const doneCard = await page.goto(`${BASE_URL}/setup?done=1`);
  await page.screenshot({ path: join(EVIDENCE_DIR, "setup-done-375-dark.png"), fullPage: true });
  check(
    "the one-time Setup complete card still renders",
    doneCard?.status() === 200 && (await page.locator('h1:has-text("Setup complete")').count()) === 1,
    `status ${doneCard?.status()}`,
  );

  const afterSetup = await page.goto(`${BASE_URL}/setup`);
  check("/setup is closed once an admin exists", afterSetup?.status() === 404, `status ${afterSetup?.status()}`);

  // Signed in, /login must not ask for the password that was just chosen.
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  check(
    "/login sends a signed-in browser to the shelf instead of a second sign-in",
    page.url() === `${BASE_URL}/`,
    page.url().replace(BASE_URL, "") || "/",
  );

  const skeleton = await page.evaluate(() => ({
    progressbar: document.querySelectorAll('[role="progressbar"]').length,
    pulse: document.querySelectorAll(".animate-pulse").length,
  }));
  check("no spinner or skeleton in front of the empty state", skeleton.progressbar === 0 && skeleton.pulse === 0);

  // The empty state, before any shelf exists: the first run's third screen.
  const emptyShots = await captureMatrix(page, "empty", "on the empty shelf");

  // The wall. Fixtures supply the list and the titles; the posters are real
  // TMDB files fetched through the app's own proxy, so this exercises the
  // bounded image path rather than a local placeholder.
  const seededShelf = seedShelf({ dbPath: DB_PATH });
  check("the verify shelf was seeded", seededShelf.titles >= 12, `${seededShelf.titles} titles`);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => {
    window.__layoutShifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.__layoutShifts.push(entry.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });

  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page
    .waitForFunction(
      () => {
        const posters = [...document.querySelectorAll("main ul img[data-poster-image]")];
        return (
          posters.length >= 12 &&
          posters.filter((image) => image.complete && image.naturalWidth > 0).length >= 12
        );
      },
      { timeout: 30_000 },
    )
    .catch(() => {});

  const wall = await page.evaluate(() => {
    const posters = [...document.querySelectorAll("main ul img[data-poster-image]")];
    const ratios = posters
      .map((image) => image.closest("li")?.querySelector("div"))
      .map((box) => {
        if (!box) return null;
        const rect = box.getBoundingClientRect();
        return rect.height > 0 ? rect.width / rect.height : null;
      })
      .filter((ratio) => ratio !== null);
    return {
      posters: posters.length,
      loaded: posters.filter((image) => image.complete && image.naturalWidth > 0).length,
      ratios,
      eager: posters.filter((image) => image.getAttribute("loading") === "eager").length,
      lazy: posters.filter((image) => image.getAttribute("loading") === "lazy").length,
      shifts: (window.__layoutShifts ?? []).reduce((total, value) => total + value, 0),
      sources: posters.slice(0, 2).map((image) => image.getAttribute("src")),
    };
  });

  check("the wall shows at least 12 posters", wall.posters >= 12, String(wall.posters));
  check(
    "every poster sits in a 2:3 box",
    wall.ratios.length === wall.posters && wall.ratios.every((ratio) => Math.abs(ratio - 2 / 3) < 0.01),
    `${wall.ratios.length} boxes`,
  );
  check(
    "posters below the first row load lazily",
    wall.eager === 4 && wall.lazy >= wall.posters - 4,
    `${wall.eager} eager / ${wall.lazy} lazy`,
  );
  check("posters load through the app's proxy", wall.loaded >= 12, `${wall.loaded}/${wall.posters} loaded`);
  check("no layout shift while the wall loads", wall.shifts < 0.01, `CLS ${wall.shifts.toFixed(3)}`);
  check(
    "the poster src is a local proxy path",
    wall.sources.every((source) => source?.startsWith("/api/img/")),
    wall.sources.join(", "),
  );

  const posterSrc = wall.sources[0];

  // Flaw 1's done-when, measured rather than eyeballed: inside one grid row every
  // card must put `2021 · Film` on the same baseline, whatever its title's line
  // count. Cards in one row share a poster top edge, so that is the row key.
  async function captionRows() {
    return page.evaluate(() => {
      const rows = new Map();
      for (const item of document.querySelectorAll("main ul li")) {
        const poster = item.querySelector("div");
        const meta = item.querySelector("p");
        if (!poster || !meta) continue;
        const key = Math.round(poster.getBoundingClientRect().top);
        const top = meta.getBoundingClientRect().top;
        rows.set(key, [...(rows.get(key) ?? []), top]);
      }
      let worst = 0;
      let cards = 0;
      for (const tops of rows.values()) {
        cards += tops.length;
        worst = Math.max(worst, Math.max(...tops) - Math.min(...tops));
      }
      return rows.size === 0 ? null : { rows: rows.size, cards, worst: Math.round(worst * 10) / 10 };
    });
  }

  const captions375 = await captionRows();
  check(
    "poster captions share one baseline at 375",
    Boolean(captions375) && captions375.rows >= 4 && captions375.worst <= 0.5,
    captions375 ? `${captions375.rows} rows, ${captions375.cards} cards, worst ${captions375.worst}px` : "no cards",
  );

  await page.setViewportSize({ width: 900, height: 900 });
  await page.waitForTimeout(150);
  const captions900 = await captionRows();
  check(
    "poster captions share one baseline at 900",
    Boolean(captions900) && captions900.rows >= 3 && captions900.worst <= 0.5,
    captions900 ? `${captions900.rows} rows, ${captions900.cards} cards, worst ${captions900.worst}px` : "no cards",
  );
  await page.setViewportSize({ width: 375, height: 812 });

  const imageResponse = await page.request.get(`${BASE_URL}${posterSrc}`);
  const imageHeaders = imageResponse.headers();
  check(
    "the proxy serves an image with a long private immutable cache",
    imageResponse.ok() &&
      (imageHeaders["content-type"] ?? "").startsWith("image/") &&
      (imageHeaders["cache-control"] ?? "").includes("immutable") &&
      (imageHeaders["cache-control"] ?? "").includes("private"),
    `${imageResponse.status()} ${imageHeaders["content-type"]} ${imageHeaders["cache-control"]}`,
  );

  // The proxy is signed-in only: an anonymous browser gets exactly nothing.
  const anonymous = await browser.newContext();
  const anonymousImage = await anonymous.request.get(`${BASE_URL}${posterSrc}`);
  check(
    "the proxy serves nothing without a session",
    anonymousImage.status() === 404,
    `status ${anonymousImage.status()}`,
  );
  await anonymous.close();

  const notTmdb = await page.request.get(`${BASE_URL}/api/img/${encodeURIComponent("https://example.com/a.jpg")}`);
  check("the image proxy rejects a non-TMDB path", notTmdb.status() === 400, `status ${notTmdb.status()}`);

  const traversal = await page.request.get(
    `${BASE_URL}/api/img/t/p/w500/${encodeURIComponent("../secret.jpg")}`,
  );
  check("the image proxy rejects path traversal", traversal.status() === 400, `status ${traversal.status()}`);

  const wallShots = await captureMatrix(page, "shelf", "on the poster wall");

  // Settings: the same screen that writes the keys, and a connection test whose
  // answer is a sentence. An unreachable port is used so no real arr is needed.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });

  // Flaw 3: the promise about encrypted keys is a property of the page, so it is
  // said once at the top; and the empty state has one name, not "Current key" on
  // one card and "Saved key" on the other two.
  const copy = await page.evaluate(() => {
    const text = document.body.innerText;
    const count = (needle) => text.split(needle).length - 1;
    return { encrypted: count("encrypted"), current: count("Current key"), saved: count("Saved key") };
  });
  check(
    "the encryption promise is told once on settings",
    copy.encrypted === 1,
    `${copy.encrypted} mention of “encrypted”`,
  );
  check(
    "the empty-key state has one name",
    copy.current === 3 && copy.saved === 0,
    `${copy.current} “Current key”, ${copy.saved} “Saved key”`,
  );

  // Which button is running has to be readable from the button. Hold the action
  // so the busy state is observable, then let it finish.
  const settingsAction = /\/settings$/;
  await page.route(settingsAction, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    // The run may already have unregistered the handler; that is not a failure
    // and must not become an unhandled rejection that kills the process.
    return route.continue().catch(() => {});
  });

  await page.fill("#radarr-url", "http://127.0.0.1:1");
  await page.fill("#radarr-secret", "not-a-real-key");
  const testClick = page.click('form:has(#radarr-url) button[value="test"]');
  await page.waitForTimeout(400);
  const busyButtons = await page.evaluate(() => {
    const form = document.querySelector("form:has(#radarr-url)");
    const buttons = [...(form?.querySelectorAll('button[type="submit"]') ?? [])];
    return buttons.map((button) => ({ label: (button.textContent ?? "").trim(), disabled: button.disabled }));
  });
  await testClick;
  check(
    "only the running button names its own work",
    busyButtons[0]?.label === "Save" &&
      busyButtons[1]?.label === "Testing…" &&
      busyButtons.every((button) => button.disabled),
    busyButtons.map((button) => `${button.label}${button.disabled ? " (disabled)" : ""}`).join(" / "),
  );

  await page.waitForSelector('form:has(#radarr-url) p[role="alert"]', { timeout: 20_000 });
  await page.unroute(settingsAction);
  const connectionMessage = (await page.textContent('form:has(#radarr-url) p[role="alert"]'))?.trim() ?? "";
  check(
    "a failed connection test answers in plain language",
    /Couldn't reach|did not answer/.test(connectionMessage),
    connectionMessage,
  );
  check(
    "no key is echoed into the connection result",
    connectionMessage.length > 0 && !connectionMessage.includes("••••"),
    connectionMessage,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-test-375-dark.png"), fullPage: true });

  // The header's own affordances: the wordmark goes home, and Settings says which
  // page is current rather than leaving it to the title.
  const nav = await page.evaluate(() => {
    const header = document.querySelector("header");
    const brand = header?.querySelector('a[href="/"]');
    const settings = header?.querySelector('a[href="/settings"]');
    return {
      brand: brand?.textContent?.trim() ?? null,
      settingsCurrent: settings?.getAttribute("aria-current") ?? null,
    };
  });
  check(
    "the wordmark links home and Settings marks the current page",
    nav.brand === "Requester" && nav.settingsCurrent === "page",
    JSON.stringify(nav),
  );

  const settingsShots = await captureMatrix(page, "settings", "on settings", "/settings");

  // The thesis promises "keys masked after paste", and every shot so far only
  // shows the unset state. Save a correctly shaped key and look at what comes back.
  // Radarr, not TMDB, so the shelf snapshot the wall evidence came from survives.
  const radarrKey = "0123456789abcdef0123456789abcdef";
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
  await page.fill("#radarr-url", "http://192.168.1.20:7878");
  await page.fill("#radarr-secret", radarrKey);
  await page.click('form:has(#radarr-url) button[value="save"]');
  await page.waitForSelector('form:has(#radarr-url) p[role="status"]', { timeout: 20_000 });

  const afterSave = await page.evaluate((key) => {
    const form = document.querySelector("form:has(#radarr-url)");
    return {
      field: form?.querySelector("#radarr-secret")?.value ?? "missing",
      plaintextOnPage: document.body.textContent.includes(key),
    };
  }, radarrKey);

  await page.reload({ waitUntil: "networkidle" });
  const afterReload = await page.evaluate((key) => {
    const card = document.querySelector("form:has(#radarr-url)")?.parentElement;
    const mask = (card?.textContent ?? "").match(/••••\w{4}/)?.[0] ?? "";
    return { mask, plaintextOnPage: document.body.textContent.includes(key) };
  }, radarrKey);

  check(
    "a saved key shows only its last four, and the plaintext is never rendered",
    afterSave.field === "" &&
      !afterSave.plaintextOnPage &&
      !afterReload.plaintextOnPage &&
      afterReload.mask.endsWith(radarrKey.slice(-4)),
    `mask ${afterReload.mask || "(none)"}; field cleared: ${afterSave.field === ""}`,
  );

  // A full-page shot of a scrolled page paints the sticky header mid-image, and
// saving scrolled the page to the Radarr card.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-saved-375-dark.png"), fullPage: true });
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-saved-900-light.png"), fullPage: true });

  // Identity has to survive at 375, where the header is tightest.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  const identity = await page.evaluate(() => {
    const node = document.querySelector("header span[title]");
    if (!node) return null;
    const box = node.getBoundingClientRect();
    const signOut = [...document.querySelectorAll("header button")].find((button) =>
      button.textContent?.includes("Sign out"),
    );
    const signOutBox = signOut?.getBoundingClientRect();
    return {
      width: Math.round(box.width),
      height: Math.round(box.height),
      // The flaw was an ellipsis, so the check is that the visible name fits.
      clipped: node.scrollWidth > node.clientWidth + 1,
      title: node.getAttribute("title"),
      pastRight: Math.round((signOutBox?.right ?? 9999) - window.innerWidth),
    };
  });
  check(
    "the signed-in name is legible and complete at 375",
    Boolean(
      identity &&
        identity.width > 0 &&
        identity.height > 0 &&
        identity.pastRight <= 0 &&
        identity.clipped === false &&
        identity.title === ADMIN.name,
    ),
    JSON.stringify(identity),
  );

  // Pending state: hold the navigation so the busy state is observable.
  await page.route(/\?q=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue().catch(() => {});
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

  // Unregistered only once the held request has answered: removing the handler
  // while it is still pending makes the eventual continue() throw.
  await page.waitForSelector("text=Nothing matches", { timeout: 20_000 });
  await page.unroute(/\?q=/);
  const zeroResult = await page.evaluate(() => ({
    line: document.querySelector("main")?.textContent?.includes("Nothing matches"),
    clear: Boolean(
      [...document.querySelectorAll("main a")].find((link) => link.textContent?.includes("Clear the search")),
    ),
    busy: document.querySelector("#q")?.getAttribute("aria-busy") ?? null,
  }));
  check(
    "a search with no results offers a way back",
    zeroResult.line === true && zeroResult.clear === true && zeroResult.busy === null,
    `line ${zeroResult.line}, clear ${zeroResult.clear}, busy ${zeroResult.busy}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "search-empty-375-dark.png"), fullPage: true });

  // Keyboard pass: every stop must show a ring, in reading order, on the two
  // screens that carry interactive controls.
  const keyboard = [
    { title: "The shelf (`/`)", stops: await keyboardPass(page, "/") },
    { title: "Settings (`/settings`)", stops: await keyboardPass(page, "/settings") },
  ];

  const rings = keyboard.map((section) => ({
    title: section.title,
    total: section.stops.length,
    ringed: section.stops.filter((s) => s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0).length,
  }));

  for (const ring of rings) {
    check(
      `every keyboard stop shows a focus ring on ${ring.title.toLowerCase()}`,
      ring.ringed === ring.total && ring.total >= 3,
      `${ring.ringed}/${ring.total}`,
    );
  }

  // The two integrations have identically labelled fields. Recording by identity
  // is only worth it if the record proves both groups were reached.
  const settingsStops = keyboard[1].stops;
  const contexts = [...new Set(settingsStops.map((s) => s.context))];
  check(
    "the settings tab order reaches both integrations",
    contexts.includes("radarr") && contexts.includes("sonarr"),
    `${settingsStops.length} stops, ${contexts.join(" / ")}`,
  );

  writeFileSync(
    join(EVIDENCE_DIR, "keyboard.md"),
    [
      "# Keyboard pass",
      "",
      "Generated by `npm run capture`. Tab order from the top of each screen at 375, stopped at the first repeat. `Context` is the form's integration type, so Radarr's and Sonarr's identically labelled fields stay distinct.",
      "",
      ...keyboard.flatMap((section) => [
        `## ${section.title}`,
        "",
        "| # | Context | Element | Label | Outline |",
        "| --- | --- | --- | --- | --- |",
        ...section.stops.map(
          (s, i) =>
            `| ${i + 1} | ${s.context} | \`${s.tag}\` | ${s.label || "(none)"} | ${s.outlineWidth} ${s.outlineStyle} |`,
        ),
        "",
      ]),
      `Every stop on both screens shows a ring: **${
        rings.every((ring) => ring.ringed === ring.total) ? "yes" : "no"
      }**.`,
      "",
    ].join("\n"),
  );

  // Sign out and back in, so the login form is exercised in a browser and not only
  // through the setup server action.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.click('header button:has-text("Sign out")');
  await page.waitForSelector("#email", { timeout: 20_000 });
  await page.fill("#email", ADMIN.email);
  await page.fill("#password", ADMIN.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('h1:has-text("What are we watching next?")', { timeout: 30_000 });
  check("signing out and back in returns to the shelf", page.url() === `${BASE_URL}/`, page.url().replace(BASE_URL, "") || "/");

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
      ...emptyShots.map((name) => `- \`${name}\` (empty state)`),
      ...wallShots.map((name) => `- \`${name}\` (poster wall)`),
      ...settingsShots.map((name) => `- \`${name}\` (settings)`),
      ...setupShots.map((name) => `- \`${name}\` (first run)`),
      "- `settings-test-375-dark.png` (a plain-language connection result)",
      "- `settings-saved-375-dark.png`, `settings-saved-900-light.png` (a saved key, masked)",
      "- `setup-done-375-dark.png` (the one-time card)",
      "- `search-pending-375-dark.png` (busy)",
      "- `search-empty-375-dark.png` (no results)",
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