import { spawn } from "node:child_process";
import { execSync } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { chromium } from "playwright";
import { clearRequests, clearRow, seed, seedRequests, seedRows, seedSeasons, SEASON_FIXTURES, readAdminUserId } from "./seed.mjs";
import { settleImages } from "./settle-images.mjs";
import { startArrStub } from "./arr-stub.mjs";
import { startPlexStub } from "./plex-stub.mjs";
import { startUpdateStub } from "./update-stub.mjs";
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

/**
 * True for youtube.com or youtube-nocookie.com and their subdomains, false for a
 * lookalike such as `notyoutube.com`. A relative URL is not a YouTube origin.
 */
function isYoutubeUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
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

/**
 * Which seasonal windows are open today, by the same UTC inclusive calendar the
 * app uses. Mirrored only so the run knows which evidence state to expect on
 * today's date; the page itself is still rendered against its own clock.
 */
const SEASON_WINDOWS = {
  christmas: [{ month: 11, day: 15 }, { month: 1, day: 5 }],
  halloween: [{ month: 10, day: 1 }, { month: 10, day: 31 }],
  valentines: [{ month: 2, day: 1 }, { month: 2, day: 15 }],
  summer: [{ month: 6, day: 1 }, { month: 8, day: 31 }],
};
const SEASON_ORDER = ["christmas", "halloween", "valentines", "summer"];
function seasonActiveToday(slug) {
  const now = new Date();
  const day = (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
  const [start, end] = SEASON_WINDOWS[slug];
  const startDay = start.month * 100 + start.day;
  const endDay = end.month * 100 + end.day;
  return startDay <= endDay ? day >= startDay && day <= endDay : day >= startDay || day <= endDay;
}
function activeSeasonSlugsToday() {
  return SEASON_ORDER.filter((slug) => seasonActiveToday(slug));
}

/**
 * The four declared combinations of one screen, produced from one recorded command.
 */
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
      await settleImages(page);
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
 * A block screenshot with the sticky header hidden.
 *
 * An element taller than the viewport is stitched by scrolling, and the sticky
 * header then paints across the cards (seen on the season grid). Hiding it for
 * the shot changes no layout — `visibility` keeps its space — and the block, not
 * the page chrome, is what these shots are evidence for.
 */
async function shotBlock(page, selector, name) {
  await page.evaluate(() => {
    const header = document.querySelector("header");
    if (header) header.style.visibility = "hidden";
  });
  try {
    await page.locator(selector).screenshot({ path: join(EVIDENCE_DIR, name) });
  } finally {
    await page.evaluate(() => {
      const header = document.querySelector("header");
      if (header) header.style.visibility = "";
    });
  }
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
        // Rail regions are named by `aria-labelledby`, whose text is the heading
        // plus every card; the data attribute names the rail without that noise.
        dataRail: node.getAttribute("data-rail"),
        // Season rows and the season page's back link carry their own markers so
        // the stop record can name them without reading a whole list's text.
        dataSeason: node.getAttribute("data-season-row"),
        dataSeasonBack: node.hasAttribute("data-season-back"),
        // Whether the stop is page content rather than chrome, so "the first
        // content stop" is a claim about the page and not about the header.
        inMain: node.closest("main") !== null,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    }, index);

    if (!stop || stop.wrapped) break;
    stops.push(stop);
  }

  return stops;
}

/**
 * The request chip as it is actually drawn.
 *
 * Read from the DOM rather than from the source, because every claim the gate
 * makes about it — the word, the box's width, whether it is a button, whether it
 * is the filled element — is a claim about what a browser painted.
 */
async function chipState(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-request-control]");
    if (!root) return null;
    const control = root.querySelector("button, [role='status']");
    const box = control?.getBoundingClientRect();
    return {
      label: (control?.innerText ?? "").trim(),
      tag: control?.tagName.toLowerCase() ?? "",
      width: box ? Math.round(box.width * 10) / 10 : null,
      height: box ? Math.round(box.height * 10) / 10 : null,
      busy: root.querySelector("button")?.getAttribute("aria-busy") ?? null,
      role: control?.getAttribute("role") ?? "",
      live: control?.getAttribute("aria-live") ?? "",
      text: root.innerText.trim(),
      sentences: [...root.querySelectorAll("p")].map((p) => p.textContent?.trim() ?? ""),
      links: [...root.querySelectorAll("a")].map((a) => a.getAttribute("href")),
      // A filled *control*, not the 6px status dot: the inert chip keeps an
      // accent marker on purpose, but nothing you can press may stay filled.
      accentControls: document.querySelectorAll("main button.bg-accent, main a.bg-accent").length,
      focused: document.activeElement === control,
      // The chip must sit between the facts row and the tagline, by DOM order.
      afterFacts: root.previousElementSibling?.tagName === "P",
      beforeTagline: String(root.nextElementSibling?.className ?? "").includes("italic"),
    };
  });
}

/**
 * Wait for an action's own sentence, not merely for a `role` to exist.
 *
 * A settings form that already shows an old message satisfies a bare
 * `p[role="status"]` wait before the new action has run, and the reload that
 * follows then races the write. Waiting for the sentence the new action is
 * about to render is the only signal that it finished.
 */
async function waitForText(page, selector, text, timeout = 20_000) {
  return page.waitForFunction(
    ({ selector, text }) => (document.querySelector(selector)?.textContent ?? "").includes(text),
    { selector, text },
    { timeout },
  );
}

async function waitForChip(page, label, timeout = 15_000) {
  return page
    .waitForFunction(
      (expected) => {
        const root = document.querySelector("[data-request-control]");
        const control = root?.querySelector("button, [role='status']");
        return (control?.innerText ?? "").trim() === expected;
      },
      label,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

/**
 * The trailer disclosures as the browser has them, not as the source wrote them.
 *
 * `open` is the browser's own state, and `src` is what the iframe would fetch;
 * together they are the claim "one player visible, and only on open". The label
 * strips the decorative chevron the summary carries for sighted readers.
 */
async function trailerState(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("details[data-trailer]")].map((details) => ({
      key: details.getAttribute("data-trailer"),
      label: details.querySelector("[data-trailer-label]")?.textContent?.trim() ?? "",
      name: details.getAttribute("name"),
      open: details.open,
      src: details.querySelector("iframe")?.getAttribute("src") ?? null,
    })),
  );
}

/**
 * The seasons block as drawn, with its place in the page.
 *
 * `castBeforeSeasons` is read from document order, not from the source: S2 put
 * the rows after the cast rail, and a markup reorder that nobody noticed would
 * otherwise pass a shot-by-eye check.
 */
async function seasonSectionState(page) {
  return page.evaluate(() => {
    const section = document.querySelector("[data-season-section]");
    if (!section) return { section: false };
    const list = section.querySelector("[data-season-list]");
    const rows = [...section.querySelectorAll("[data-season-row]")].map((node) => {
      const paragraphs = [...node.querySelectorAll("p")];
      return {
        number: node.getAttribute("data-season-row"),
        label: paragraphs[0]?.textContent?.trim() ?? "",
        meta: paragraphs[1]?.textContent?.trim() ?? "",
        href: node.getAttribute("href") ?? "",
        poster: node.querySelector("[data-season-poster]")?.getAttribute("src") ?? null,
        fallback: node.querySelector("[data-season-poster]")
          ? null
          : (node.querySelector("div > span[aria-hidden]")?.textContent?.trim() ?? null),
        availability:
          node.querySelector("[data-season-card-availability]")?.textContent?.trim() || null,
      };
    });
    const cast = document.querySelector("[data-cast-section]");
    const trailer = document.querySelector("[data-trailer-section]");
    const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    return {
      section: true,
      heading: section.querySelector("h2")?.textContent?.trim() ?? null,
      rows,
      scope: section.querySelector("[data-season-scope]")?.textContent?.trim() ?? null,
      display: list ? getComputedStyle(list).display : null,
      gridColumns: list ? getComputedStyle(list).gridTemplateColumns : null,
      castBeforeSeasons: cast ? before(cast, section) : null,
      seasonsBeforeTrailer: trailer ? before(section, trailer) : null,
    };
  });
}

/** One season page's content, read from what the browser drew. */
async function seasonPageState(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("[data-episode]")].map((node) => {
      const paragraphs = [...node.querySelectorAll("p")];
      const title = paragraphs[0] ?? null;
      return {
        number: node.getAttribute("data-episode"),
        name: title?.textContent?.trim() ?? "",
        // The unaired state is a colour, not only an attribute: a class that
        // never reached the element would pass an attribute-only check.
        color: title ? getComputedStyle(title).color : null,
        unaired: node.hasAttribute("data-episode-unaired"),
        meta: paragraphs[1]?.textContent?.trim() ?? "",
        synopsis: paragraphs[2]?.textContent?.trim() ?? null,
        still: node.querySelector("[data-episode-still]")?.getAttribute("src") ?? null,
        href: node.querySelector("[data-episode-link]")?.getAttribute("href") ?? null,
        status: node.querySelector("[data-episode-status]")?.getAttribute("data-episode-status") ?? null,
        statusText: node.querySelector("[data-episode-status]")?.textContent?.trim() ?? null,
      };
    });

    return {
      heading: document.querySelector("h1")?.textContent?.trim() ?? null,
      meta: document.querySelector("[data-season-meta]")?.textContent?.trim() ?? null,
      availability: document.querySelector("[data-season-availability]")?.textContent?.trim() ?? null,
      overview: document.querySelector("[data-season-overview]")?.textContent?.trim() ?? null,
      backText: document.querySelector("[data-season-back]")?.textContent?.trim() ?? null,
      backHref: document.querySelector("[data-season-back]")?.getAttribute("href") ?? null,
      hero: document.querySelector("[data-season-hero]") !== null,
      poster: document.querySelector("[data-season-hero] [data-season-poster]")?.getAttribute("src") ?? null,
      heroFallback: document.querySelector("[data-season-hero] span[aria-hidden]")?.textContent?.trim() ?? null,
      backdrop: document.querySelector("[data-season-hero] img[aria-hidden='true']")?.getAttribute("src") ?? null,
      stills: document.querySelectorAll("[data-episode-still]").length,
      rows,
      empty: document.querySelector("[data-season-empty]")?.textContent?.trim() ?? null,
      error: document.querySelector("[data-season-error]")?.textContent?.trim() ?? null,
      chip: document.querySelectorAll("[data-request-control]").length,
      stale: document.body.innerText.includes("Showing what we saved earlier"),
      tryAgain: [...document.querySelectorAll("a, button")].some(
        (node) => node.textContent?.trim() === "Try again",
      ),
    };
  });
}

/**
 * The episode page as the browser drew it. One helper for the four states the
 * capture asserts: banner, identity, synopsis, and the two neighbours.
 */
async function episodePageState(page) {
  return page.evaluate(() => ({
    banner: document.querySelector("[data-episode-banner]")?.getAttribute("src") ?? null,
    heading: document.querySelector("h1")?.textContent?.trim() ?? null,
    meta: document.querySelector("[data-episode-meta]")?.textContent?.trim() ?? null,
    overview: document.querySelector("[data-episode-overview]")?.textContent?.trim() ?? null,
    back: document.querySelector("[data-episode-back]")?.getAttribute("href") ?? null,
    prev: document.querySelector("[data-episode-prev]")?.getAttribute("href") ?? null,
    next: document.querySelector("[data-episode-next]")?.getAttribute("href") ?? null,
  }));
}

/**
 * The cast rail as the browser has it: every card's box, every photo's source,
 * and the rail's own scrollport. The box and the source are read per card rather
 * than from the first card, because "six cards" and "one card, six times" look
 * identical through a single sample.
 */
async function castState(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll("[data-cast-card]")];
    const rail = document.querySelector('[data-rail="cast"]');
    const photoSrcs = [...document.querySelectorAll("[data-cast-photo]")].map((img) => img.getAttribute("src") ?? "");
    return {
      cards: cards.length,
      photos: photoSrcs,
      names: [...document.querySelectorAll("[data-cast-card] h3")].map((node) => node.textContent?.trim()),
      characters: [...document.querySelectorAll("[data-cast-card] p")].map((node) => node.textContent?.trim()),
      fallbacks: cards
        .filter((card) => !card.querySelector("[data-cast-photo]"))
        .map((card) => card.textContent?.trim()),
      aspects: cards.map((card) => {
        const box = card.querySelector("div")?.getBoundingClientRect();
        return box && box.height > 0 ? box.width / box.height : null;
      }),
      rail: rail ? { scrollWidth: rail.scrollWidth, clientWidth: rail.clientWidth } : null,
      metaTops: cards.map((card) => {
        const meta = card.querySelector("p");
        return meta ? Math.round(meta.getBoundingClientRect().top * 10) / 10 : -1;
      }),
    };
  });
}

/**
 * The title page's discovery rails: their headings, their cards and where each
 * card points. One sample per rail, because "three rails" and "one rail drawn
 * three times" look identical from the wrapper alone.
 */
async function titleRailState(page) {
  return page.evaluate(() => {
    const rails = [...document.querySelectorAll("[data-title-rails] section[data-rail-section]")];
    return {
      present: document.querySelector("[data-title-rails]") !== null,
      labels: rails.map((rail) => rail.querySelector("h2")?.textContent?.trim() ?? ""),
      cards: rails.map((rail) => rail.querySelectorAll("li").length),
      hrefs: rails.map((rail) =>
        [...rail.querySelectorAll("a[href]")].map((link) => link.getAttribute("href")),
      ),
    };
  });
}

/**
 * A rail's arrow controls as drawn. `shown` reads the computed display because
 * the buttons exist at 375 but are hidden by `sm:flex`; counting nodes would
 * call that a mobile control.
 */
async function railArrowState(page, railId) {
  return page.evaluate((id) => {
    const rail = document.querySelector(`[data-rail="${id}"]`);
    const prev = document.querySelector(`[data-rail-prev="${id}"]`);
    const next = document.querySelector(`[data-rail-next="${id}"]`);
    const shown = (node) => node !== null && getComputedStyle(node).display !== "none";
    return {
      rail: rail !== null,
      scrollLeft: rail?.scrollLeft ?? -1,
      scrollable: rail ? rail.scrollWidth > rail.clientWidth : false,
      prev: prev ? { disabled: prev.disabled, shown: shown(prev) } : null,
      next: next ? { disabled: next.disabled, shown: shown(next) } : null,
    };
  }, railId);
}

async function waitForRailScroll(page, railId, direction, from = 1) {
  return page
    .waitForFunction(
      ({ id, dir, origin }) => {
        const rail = document.querySelector(`[data-rail="${id}"]`);
        if (!rail) return false;
        return dir === "forward" ? rail.scrollLeft > origin + 1 : rail.scrollLeft <= 1;
      },
      { id: railId, dir: direction, origin: from },
      { timeout: 5_000 },
    )
    .then(() => true)
    .catch(() => false);
}

/**
 * A local stand-in for TMDB's search endpoint.
 *
 * Search and detail are the two lane-1 surfaces that read upstream, and the
 * verify database has no credential — by design, because the capture's first
 * assertion is the unconfigured state. A stub lets the same run photograph
 * results without a real key, with the answer fixed so a screenshot means the
 * same thing on every run. `TMDB_API_ROOT` (read by the metadata client at
 * import) points the server here; production never sets it.
 *
 * The payload deliberately includes one person and one malformed item: the
 * capture asserts they never reach the wall.
 */
const SEARCH_STUB = {
  page: 1,
  total_pages: 2,
  total_results: 4,
  results: [
    {
      id: 438631,
      media_type: "movie",
      title: "Dune",
      release_date: "2021-09-15",
      overview: "Spice, sand and a very large worm.",
      poster_path: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
      vote_average: 7.8,
    },
    {
      id: 84773,
      media_type: "tv",
      name: "The Lord of the Rings: The Rings of Power",
      first_air_date: "2022-09-01",
      overview: "Rings, and where they came from.",
      poster_path: "/bMXWXKM9ydUmMTNvDnYo9QtCBRt.jpg",
      vote_average: 7.1,
    },
    { id: 9001, media_type: "person", name: "A Person" },
    { id: 9002 },
  ],
};

/**
 * Season payloads the stub can answer.
 *
 * Only the seasons the capture fetches live here. A season with a cached row
 * never reaches the stub, which is the point: the counter below is how "a warm
 * page made no call" becomes an assertion instead of a hope.
 *
 * Season 2 of The Chosen is the one the run opens cold, so its payload is the
 * one that must look like a real answer.
 */
const SEASON_STUB = {
  "37854:1": {
    name: "Season 1",
    overview: "A rubber boy sets out from the East Blue to find the world's greatest treasure.",
    air_date: "1999-10-20",
    episodes: [
      { episode_number: 1, name: "I'm Luffy!", air_date: "1999-10-20", runtime: 24, overview: "Luffy sets out to sea and meets a boy who wants to be a pirate." },
      { episode_number: 2, name: "The Man in the Straw Hat", air_date: "1999-11-03", runtime: 24, overview: "A swordsman is held captive by a navy captain with a grudge." },
      { episode_number: 3, name: "Morgan versus Luffy!", air_date: "1999-11-10", runtime: 24, overview: "The crew gains a swordsman and the navy loses an officer." },
      { episode_number: 4, name: "Luffy's Past!", air_date: "1999-11-17", runtime: 24, overview: "A childhood memory explains the hat and the promise behind it." },
      // Far enough out that the evidence does not turn into a screenshot of
      // "Missing" when the calendar catches up with it.
      { episode_number: 5, name: "A New Morning", air_date: "2030-12-05", runtime: 24, overview: "A new island, a new crewmate, and a morning nobody expected." },
      { episode_number: 6, name: "The Great Adventure", air_date: "2030-12-12", runtime: 24, overview: "The crew sets a course the map does not have a name for." },
    ],
  },
  "85077:2": {
    name: "Season 2",
    overview: "The group grows, the opposition notices, and the sermons start to cost something.",
    poster_path: "/h1gDWOLatQBeqYnDLPUXtgFjWXL.jpg",
    air_date: "2021-04-04",
    episodes: [
      { episode_number: 1, name: "Thunder", air_date: "2021-04-04", runtime: 55, still_path: "/veYGGZcBkrrJ73WFtfjPVxmlm3t.jpg", overview: "Tension builds among the disciples as the fame of Jesus spreads." },
      { episode_number: 2, name: "I Saw You", air_date: "2021-04-13", runtime: 48, still_path: "/97LTcBNO5myOVy5tmtO2eXOLBgs.jpg", overview: "A mysterious visitor seeks to meet Jesus, and the disciples are hesitant." },
      { episode_number: 3, name: "Matthew 4:24", air_date: "2021-04-13", runtime: 51, still_path: "/xZzug3qFNJdz5vo8YnQdRe8V7cs.jpg", overview: "A long day turns into night as the disciples help Jesus with a large crowd." },
      { episode_number: 4, name: "The Perfect Opportunity", air_date: "2021-05-11", runtime: 47, still_path: "/bGfgX3nX5xgWOWzmvHcItyCXbtX.jpg", overview: "Jesus and the disciples head to Jerusalem for the Feast of Tabernacles." },
      { episode_number: 5, name: "Spirit", air_date: "2021-05-23", runtime: 52, still_path: "/qglp6jovceCGncL6vPfF1d4Dvei.jpg", overview: "Jesus is pursued by Simon the Zealot after stirring the water." },
      { episode_number: 6, name: "Unlawful", air_date: "2021-06-23", runtime: 44, still_path: "/zsdnjukB2Qm52odGXE8DcrYqwOK.jpg", overview: "Matthew and Simon search for Mary in the city." },
      { episode_number: 7, name: "Reckoning", air_date: "2021-06-30", runtime: 56, still_path: "/r3tZUs2inkBLofPHh6Da8JKQ6yt.jpg", overview: "Quintus sends Gaius after learning where Jesus has gone." },
      { episode_number: 8, name: "Beyond Mountains", air_date: "2021-07-11", runtime: 61, still_path: "/oXVWhQzhrbnFnotQfn4xNPRUyym.jpg", overview: "Jesus and Matthew prepare the sermon on the mount." },
    ],
  },
};

/**
 * Every TMDB path the stub was asked for.
 *
 * The season evidence claims a warm title render makes no call and a season
 * view makes exactly one, so the stub keeps the receipt. Filtering by path
 * shape (not by substring) matters: `/3/tv/on_the_air` is a list call, not a
 * season call, and a loose match would count it.
 */
const tmdbRequests = [];
const seasonRequests = () =>
  tmdbRequests.filter((path) => /^\/3\/tv\/\d+\/season\/\d+$/.test(path));
const detailRequests = () => tmdbRequests.filter((path) => /^\/3\/tv\/\d+$/.test(path));

/** Seasons the stub should fail, flipped between navigations by the capture. */
const failedSeasons = new Set();

const stub = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  tmdbRequests.push(url.pathname);

    const searchKind = url.pathname.match(/^\/3\/search\/(multi|movie|tv)$/)?.[1] ?? null;
  if (searchKind) {
    const query = (url.searchParams.get("query") ?? "").trim().toLowerCase();
    // One query is answered with a failure so the error panel is photographed
    // and asserted, not just designed.
    if (query === "boom") {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ status_message: "Internal error." }));
      return;
    }
    const body =
      query === "one piece"
        ? {
            page: 1,
            total_pages: 1,
            total_results: 2,
            results: [
              {
                id: 37854,
                media_type: "tv",
                name: "One Piece",
                first_air_date: "1999-10-20",
                overview: "A rubber man and his crew go looking for the world's greatest treasure.",
                poster_path: "/dB4EDhre2dsC2kxYDavyKWqLQwi.jpg",
                vote_average: 8.7,
              },
              {
                id: 438631,
                media_type: "movie",
                title: "Dune",
                release_date: "2021-09-15",
                overview: "Spice, sand and a very large worm.",
                poster_path: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
                vote_average: 7.8,
              },
            ],
          }
        : query === "zzzzz"
          ? { page: 1, total_pages: 0, total_results: 0, results: [] }
                    : SEARCH_STUB;
    // The catalogue fallback asks each typed catalogue by name when the mixed
    // search finds nothing; only the kind's own half of the fixture answers, so
    // a zero-result page is honest on all three paths.
    const kindBody =
      searchKind === "multi"
        ? body
        : {
            ...body,
            total_results: (body.results ?? []).filter((item) => item.media_type === searchKind).length,
            results: (body.results ?? []).filter((item) => item.media_type === searchKind),
          };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(kindBody));
    return;
  }

  const season = url.pathname.match(/^\/3\/tv\/(\d+)\/season\/(\d+)$/);
  if (season) {
    const key = `${season[1]}:${season[2]}`;
    if (failedSeasons.has(key)) {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ status_message: "Internal error." }));
      return;
    }
    const body = SEASON_STUB[key];
    if (!body) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ status_message: "The resource you requested could not be found." }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ...body, season_number: Number(season[2]) }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ status_message: "The resource you requested could not be found." }));
});

await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
const stubPort = stub.address().port;
process.env.TMDB_API_ROOT = `http://127.0.0.1:${stubPort}/3`;

// Radarr and Sonarr, on two ports like the real thing. Started before the server
// so the integration rows can point at them; their behaviour is set per title
// below, so one run can photograph all four words.
const radarrStub = await startArrStub({ kind: "radarr", postDelayMs: 900 });
const sonarrStub = await startArrStub({ kind: "sonarr" });

// Plex, for the availability tag and the request guard. Its token is fixed so
// the settings form can be filled deterministically; the stub records every
// call so the evidence can prove a page render never opened one.
const plexStub = await startPlexStub({});

// The operator's release manifest. Started before the server because the row
// checks on the first settings render; the version and a failure are switched
// per assertion below.
const updateStub = await startUpdateStub({ version: "0.1.0-verify" });
process.env.UPDATE_MANIFEST_URL = updateStub.url;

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
  // Evidence is judged as a still. Transitions (the wordmark's colour among
  // them) make a frame taken 16 ms after a theme switch ambiguous, so they are
  // off for the whole run; the layout and colours are the ones the build ships.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "*,*::before,*::after{transition:none!important;animation:none!important}";
      document.head.append(style);
    });
  });
  const consoleErrors = [];
  const youtubeRequests = [];
  page.on("request", (request) => {
    if (request.url().includes("youtube-nocookie.com")) youtubeRequests.push(request.url());
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const url = message.location()?.url ?? "";
    // Third-party players log their own network and consent errors into the
    // page's console. They are not the app's errors, so they are filtered by
    // origin — not by message text, which would also hide an app error that
    // mentioned YouTube.
    if (isYoutubeUrl(url)) return;
    // The run deliberately requests /setup after setup, and a browse URL with a
    // bad segment, to prove both 404. Those two errors are assertions passing.
    if (message.text().includes("404") && (url.includes("/setup") || url.includes("/browse/"))) return;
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

  // Browse with no credential: the state that tells an admin which piece is
  // missing, and a member who to ask.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const browseUnconfigured = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      heading: document.querySelector("main h1")?.textContent?.trim() ?? "",
      // The page line explains what the lists are for; the panel names the
      // cause. Repeating one sentence in both places is what the gate caught.
      explains: text.includes("TMDB fills these lists."),
      cause: text.includes("TMDB isn’t connected."),
      repeats: text.split("TMDB fills these lists.").length - 1,
      settings: [...document.querySelectorAll("main a")].some(
        (link) => link.getAttribute("href") === "/settings/integrations",
      ),
      posters: document.querySelectorAll("main img[data-poster-image]").length,
    };
  });
  check(
    "browse with no credential names the cause once and who can fix it",
    browseUnconfigured.cause &&
      browseUnconfigured.explains &&
      browseUnconfigured.repeats === 1 &&
      browseUnconfigured.settings &&
      browseUnconfigured.posters === 0,
    `${browseUnconfigured.heading} — cause ${browseUnconfigured.cause}, repeats ${browseUnconfigured.repeats}, settings ${browseUnconfigured.settings}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "browse-unconfigured-375-dark.png"), fullPage: true });

  // The vault before any integration exists: one sentence naming what is missing
  // and the way to the fix, not a page of zeroes that looks like an empty library.
  await page.goto(`${BASE_URL}/settings/vault`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const vaultUnconfigured = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      heading: document.querySelector("main h1")?.textContent?.trim() ?? "",
      plex: text.includes("Plex isn’t configured."),
      explains: text.includes("The vault reads its library inventory from Plex."),
      settings: [...document.querySelectorAll("main a")].some(
        (link) => link.getAttribute("href") === "/settings/integrations",
      ),
      stats: document.querySelectorAll("[data-stat]").length,
      refresh: [...document.querySelectorAll("main button")].filter((button) =>
        button.textContent?.includes("Refresh"),
      ).length,
    };
  });
  check(
    "the vault before configuration names the missing integration and offers the fix",
    vaultUnconfigured.heading === "Media vault" &&
      vaultUnconfigured.plex &&
      vaultUnconfigured.explains &&
      vaultUnconfigured.settings &&
      vaultUnconfigured.stats === 0 &&
      vaultUnconfigured.refresh === 0,
    `${vaultUnconfigured.heading}: plex ${vaultUnconfigured.plex}, stats ${vaultUnconfigured.stats}, refresh ${vaultUnconfigured.refresh}`,
  );
  const vaultUnconfiguredShots = await captureMatrix(
    page,
    "vault-unconfigured",
    "on the vault before configuration",
    "/settings/vault",
  );

  // The rails. Fixtures supply the lists and the titles; the posters are real
  // TMDB files fetched through the app's own proxy, so this exercises the
  // bounded image path rather than a local placeholder. All nine rows are seeded
  // here, because home now draws the same rails browse does, and the four genre
  // rows are the genre evidence.
  const seededRows = seedRows({ dbPath: DB_PATH });
  check(
    "the verify rows were seeded",
    seededRows.rows === 17,
    `${seededRows.rows} rows, ${seededRows.titles} titles`,
  );
  check(
    "the title-page discover rails were seeded",
    seededRows.titleRails === 6,
    `${seededRows.titleRails} rails`,
  );

  // Plex is configured through the real form, tested, and synced against the
  // stub before any shelf shot. That makes the tag below the product's own write
  // path rather than a fixture inserted behind the app's back.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/integrations`, { waitUntil: "networkidle" });
  await page.fill("#plex-url", plexStub.url);
  await page.fill("#plex-secret", plexStub.token);
  await page.click('form:has(#plex-url) button[value="save"]');
  await waitForText(page, 'form:has(#plex-url) p[role="status"]', "Plex settings saved");

  await page.click('form:has(#plex-url) button[value="test"]');
  await waitForText(page, 'form:has(#plex-url) p[role="status"]', "answered");
  await page.reload({ waitUntil: "networkidle" });
  const plexCardText = () =>
    page.evaluate(
      () => document.querySelector("form:has(#plex-url)")?.parentElement?.textContent ?? "",
    );
  const plexCheckLine = await plexCardText();
  check(
    "a Plex test of the saved row leaves a past-tense stamp",
    /Last check passed · just now/.test(plexCheckLine),
    plexCheckLine.includes("Last check") ? "stamp present" : "no stamp",
  );

  await page.click('form:has(#plex-url) button[value="sync"]');
  await waitForText(page, 'form:has(#plex-url) p[role="status"]', "Synced 3 titles");
  await page.reload({ waitUntil: "networkidle" });
  const plexSyncLine = await plexCardText();
  check(
    "the Plex block reports the last sync and its title and episode inventory",
    /Last synced .* · 3 titles · 3 episodes/.test(plexSyncLine),
    plexSyncLine.includes("Last synced") ? "line present" : "no line",
  );
  check(
    "the Plex block offers Test and Sync now",
    (await page.locator('form:has(#plex-url) button[value="test"]').count()) === 1 &&
      (await page.locator('form:has(#plex-url) button[value="sync"]').count()) === 1,
    "controls present",
  );

  // Everything below is a page render: none of them may open a Plex socket.
  const plexCallsAfterSetup = plexStub.calls.length;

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
        const first = document.querySelector('main [data-rail="popular"]');
        const posters = [...(first?.querySelectorAll("img[data-poster-image]") ?? [])];
        return (
          posters.length >= 12 &&
          posters.slice(0, 4).every((image) => image.complete && image.naturalWidth > 0)
        );
      },
      { timeout: 30_000 },
    )
    .catch(() => {});

  const wall = await page.evaluate(() => {
    const rails = [...document.querySelectorAll("main [data-rail]")].map((rail) => {
      const posters = [...rail.querySelectorAll("img[data-poster-image]")];
      const box = rail.getBoundingClientRect();
      const cards = [...rail.querySelectorAll("li")].map((item) => {
        const rect = item.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      });
      return {
        id: rail.getAttribute("data-rail"),
        label: rail.closest("section")?.querySelector("h2")?.textContent?.trim() ?? "",
                posters: posters.length,
        cards: cards.length,
        decoded: posters.filter((image) => image.complete && image.naturalWidth > 0).length,
        eager: posters.filter((image) => image.getAttribute("loading") === "eager").length,
        lazy: posters.filter((image) => image.getAttribute("loading") === "lazy").length,
        clientWidth: rail.clientWidth,
        scrollWidth: rail.scrollWidth,
        fullyVisible: cards.filter((card) => card.left >= box.left - 0.5 && card.right <= box.right + 0.5).length,
        partlyVisible: cards.filter((card) => card.right > box.left + 1 && card.left < box.right - 1).length,
        ratios: [...rail.querySelectorAll("li > a > div")].map((posterBox) => {
          const rect = posterBox.getBoundingClientRect();
          return rect.height > 0 ? rect.width / rect.height : null;
        }),
      };
    });
    const posters = [...document.querySelectorAll("main img[data-poster-image]")];
    return {
      rails,
      posters: posters.length,
      eager: posters.filter((image) => image.getAttribute("loading") === "eager").length,
      lazy: posters.filter((image) => image.getAttribute("loading") === "lazy").length,
      ratios: rails.flatMap((rail) => rail.ratios).filter((ratio) => ratio !== null),
      shifts: (window.__layoutShifts ?? []).reduce((total, value) => total + value, 0),
      sources: posters.slice(0, 2).map((image) => image.getAttribute("src")),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

  // The tag is a page-time fact from SQLite. A render must not add a Plex call,
  // and the pill must sit inside the poster box rather than over the title art.
  const shelfTags = await page.evaluate(() => {
    const tags = {};
    let inside = true;
    for (const link of document.querySelectorAll('main a[href^="/browse/"]')) {
      const pill = link.querySelector("[data-availability]");
      const href = link.getAttribute("href");
      tags[href] = pill ? pill.textContent.trim() : null;
      if (pill) {
        const box = link.querySelector("div");
        const pillBox = pill.getBoundingClientRect();
        const posterBox = box.getBoundingClientRect();
        if (
          pillBox.left < posterBox.left - 0.5 ||
          pillBox.top < posterBox.top - 0.5 ||
          pillBox.right > posterBox.right + 0.5 ||
          pillBox.bottom > posterBox.bottom + 0.5
        ) {
          inside = false;
        }
      }
    }
    return { tags, inside };
  });
  check(
    "the shelf tags the film Plex owns and leaves the others alone",
    shelfTags.tags["/browse/movie/475557"] === "On Plex" &&
      shelfTags.tags["/browse/movie/634649"] == null,
    `owned ${shelfTags.tags["/browse/movie/475557"] ?? "(none)"}, unowned ${
      shelfTags.tags["/browse/movie/634649"] ?? "(none)"
    }`,
  );
  check(
    "the availability pill stays inside the poster box",
    shelfTags.inside === true,
    shelfTags.inside ? "inside" : "overflows",
  );
  check(
    "a shelf render opened no Plex socket",
    plexStub.calls.length === plexCallsAfterSetup,
    `${plexStub.calls.length - plexCallsAfterSetup} call(s) during render`,
  );

  // The pill's placement is the kind of thing a sentence cannot score, so the
  // gate gets the card itself: the tag over the poster's top-left corner, in
  // both themes, at the width where the poster is smallest.
  const ownedCard = page.locator('main a[href="/browse/movie/475557"]').first();
  await ownedCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await ownedCard.screenshot({ path: join(EVIDENCE_DIR, "poster-on-plex-375-dark.png") });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.waitForTimeout(150);
  await ownedCard.screenshot({ path: join(EVIDENCE_DIR, "poster-on-plex-375-light.png") });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  await page.goto(`${BASE_URL}/browse/movie/475557`, { waitUntil: "networkidle" });
  const ownedTitlePage = await page.evaluate(() => ({
    tag: document.querySelector("main [data-availability]")?.textContent?.trim() ?? null,
    control: (document.querySelector("[data-request-control]")?.textContent ?? "").replace(/\s+/g, " ").trim(),
    ask: (document.querySelector("[data-request-control]")?.textContent ?? "").includes("Ask for it"),
    stale: document.body.innerText.includes("Showing what we saved earlier"),
  }));
  check(
    "an owned title page says Ready to watch with On Plex, and offers no request",
    ownedTitlePage.tag === "On Plex" &&
      ownedTitlePage.control.includes("Ready to watch") &&
      ownedTitlePage.control.includes("On Plex") &&
      ownedTitlePage.ask === false &&
      ownedTitlePage.stale === false,
    `${ownedTitlePage.tag}; ${ownedTitlePage.control}; stale ${ownedTitlePage.stale}`,
  );

  const ownedAsk = await page.evaluate(async () => {
    const response = await fetch("/api/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mediaType: "movie", tmdbId: 475557, intent: "request" }),
    });
    return { status: response.status, body: await response.json() };
  });
  check(
    "asking for an owned title answers ready and posts nothing to arr",
    ownedAsk.status === 200 &&
      ownedAsk.body.status === "ready" &&
      Array.isArray(ownedAsk.body.sources) &&
      ownedAsk.body.sources.includes("plex") &&
      !radarrStub.calls.some((call) => call.startsWith("POST")),
    `HTTP ${ownedAsk.status}, status ${ownedAsk.body.status}, sources ${(ownedAsk.body.sources ?? []).join("+")}`,
  );

  const ownedShots = await captureMatrix(page, "title-owned", "on an owned title", "/browse/movie/475557");
  check(
    "the owned title was photographed at both widths and themes",
    ownedShots.length === 4,
    `${ownedShots.length} combinations`,
  );

  // The shelf checks below read the DOM, so come back to the page they describe
  // after the title-page detour.
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });

    check(
    "the home page leads with Just added, then the three named rails",
    wall.rails.map((rail) => rail.id).join("|") === "recent|popular|cinemas|airing" &&
      wall.rails.map((rail) => rail.label).join("|") ===
        "Just added|Popular this week|Films in cinemas soon|Airing this week",
    wall.rails.map((rail) => `${rail.id}:${rail.label}`).join(" / "),
  );
  check(
    "every rail renders its titles",
    wall.rails.length === 4 &&
      wall.rails.map((rail) => rail.cards).join("/") === "3/19/12/12" &&
      wall.rails.map((rail) => rail.posters).join("/") === "2/19/12/12",
    wall.rails.map((rail) => `${rail.posters} posters of ${rail.cards}`).join(" / "),
  );
  check(
    "every poster box is 2:3, the uncached show's placeholder included",
    wall.ratios.length === wall.rails.reduce((total, rail) => total + rail.cards, 0) &&
      wall.ratios.every((ratio) => Math.abs(ratio - 2 / 3) < 0.01),
    `${wall.ratios.length} boxes`,
  );
  check(
    "the first rail decodes the posters it shows",
    (wall.rails[0]?.decoded ?? 0) >= 2,
    `${wall.rails[0]?.decoded ?? 0} decoded`,
  );
  check(
    "a rail is wider than the screen, and the page is not",
    wall.rails.every((rail) => rail.scrollWidth > rail.clientWidth) && wall.overflow <= 1,
    `${wall.rails.map((rail) => `${rail.scrollWidth}>${rail.clientWidth}`).join(" / ")}, page overflow ${wall.overflow}`,
  );
  check(
    "the third poster is cut off, so the rail reads as a rail",
    (wall.rails[0]?.fullyVisible ?? 0) >= 2 && (wall.rails[0]?.partlyVisible ?? 0) >= 3,
    `${wall.rails[0]?.fullyVisible} whole, ${wall.rails[0]?.partlyVisible} in view`,
  );
    check(
    "only the first rail's first four posters load eagerly",
    wall.eager === Math.min(4, wall.rails[0]?.posters ?? 0) &&
      wall.rails.slice(1).every((rail) => rail.eager === 0) &&
      wall.lazy === wall.posters - wall.eager,
    `${wall.eager} eager / ${wall.lazy} lazy`,
  );
  check("posters load through the app's proxy", wall.rails[0]?.decoded >= 2, `${wall.sources.join(", ")}`);
  check("no layout shift while the rails load", wall.shifts < 0.01, `CLS ${wall.shifts.toFixed(3)}`);
  check(
    "the poster src is a local proxy path",
    wall.sources.every((source) => source?.startsWith("/api/img/")),
    wall.sources.join(", "),
  );

  const posterSrc = wall.sources[0];

  // Flaw 1's done-when, measured rather than eyeballed: inside one rail every
  // card must put `2021 · Film` on the same baseline, whatever its title's line
  // count. A rail is a single row now, so the assertion is per rail rather than
  // per grid row.
  async function captionRows() {
    return page.evaluate(() => {
      const rails = [...document.querySelectorAll("main [data-rail]")].map((rail) => {
        const tops = [...rail.querySelectorAll("li")].map((item) => {
          const poster = item.querySelector("div");
          const meta = item.querySelector("p");
          if (!poster || !meta) return null;
          return meta.getBoundingClientRect().top;
        }).filter((top) => top !== null);
        return {
          cards: tops.length,
          worst: tops.length > 0 ? Math.max(...tops) - Math.min(...tops) : 0,
        };
      });
      if (rails.length === 0) return null;
      return {
        rails: rails.length,
        cards: rails.reduce((total, rail) => total + rail.cards, 0),
        worst: Math.round(Math.max(...rails.map((rail) => rail.worst)) * 10) / 10,
      };
    });
  }

  const captions375 = await captionRows();
  check(
    "poster captions share one baseline in each rail at 375",
    Boolean(captions375) && captions375.rails === 4 && captions375.cards >= 36 && captions375.worst <= 0.5,
    captions375 ? `${captions375.rails} rails, ${captions375.cards} cards, worst ${captions375.worst}px` : "no cards",
  );

  await page.setViewportSize({ width: 900, height: 900 });
  await page.waitForTimeout(150);
  const captions900 = await captionRows();
  check(
    "poster captions share one baseline in each rail at 900",
    Boolean(captions900) && captions900.rails === 4 && captions900.worst <= 0.5,
    captions900 ? `${captions900.rails} rails, ${captions900.cards} cards, worst ${captions900.worst}px` : "no cards",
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

  // Lane 3, the browse rails. One fixture set per rail, and the two filtered
  // editions of the popular rail, so a rail appearing empty here means the id in
  // `seed.mjs` and the row id in `tmdb.ts` have drifted apart — which is exactly
  // what these assertions are for.
  await page.setViewportSize({ width: 375, height: 812 });

  /** Everything the rails assertions need, read from the DOM at the current width. */
  async function railState(path) {
    await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
    return page.evaluate(() => {
      const rails = [...document.querySelectorAll("main [data-rail]")].map((rail) => {
        const section = rail.closest("section");
        const box = rail.getBoundingClientRect();
        const cards = [...rail.querySelectorAll("li")].map((item) => {
          const anchor = item.querySelector("a");
          const rect = item.getBoundingClientRect();
          return { href: anchor?.getAttribute("href") ?? "", left: rect.left, right: rect.right };
        });
        return {
          id: rail.getAttribute("data-rail"),
          label: section?.querySelector("h2")?.textContent?.trim() ?? "",
          note: section?.querySelector("p")?.textContent?.trim() ?? "",
          cards: cards.length,
          hrefs: cards.map((card) => card.href),
          posters: rail.querySelectorAll("img[data-poster-image]").length,
          // Only the poster counts, not the w92 blur behind it: the placeholder
          // is a different image and a different decision.
          eager: rail.querySelectorAll("img[data-poster-image][loading='eager']").length,
          clientWidth: rail.clientWidth,
          scrollWidth: rail.scrollWidth,
          fullyVisible: cards.filter((card) => card.left >= box.left - 0.5 && card.right <= box.right + 0.5)
            .length,
          partlyVisible: cards.filter((card) => card.right > box.left + 1 && card.left < box.right - 1)
            .length,
          ratios: [...rail.querySelectorAll("li > a > div")].map((posterBox) => {
            const rect = posterBox.getBoundingClientRect();
            return rect.height > 0 ? rect.width / rect.height : null;
          }),
        };
      });
      const chips = [...document.querySelectorAll('nav[aria-label="Filter by type"] a')].map((link) => ({
        label: link.textContent?.trim() ?? "",
        href: link.getAttribute("href"),
        current: link.getAttribute("aria-current"),
      }));
      const genreChips = [
        ...document.querySelectorAll('nav[aria-label="Filter by genre"] > ul a'),
      ].map((link) => ({
        label: link.textContent?.trim() ?? "",
        href: link.getAttribute("href"),
        current: link.getAttribute("aria-current"),
      }));
      const seasonChips = [
        ...document.querySelectorAll('nav[aria-label="Seasonal collections"] a'),
      ].map((link) => ({
        label: link.textContent?.trim() ?? "",
        href: link.getAttribute("href"),
        current: link.getAttribute("aria-current"),
      }));
      const genreNav = document.querySelectorAll('nav[aria-label="Filter by genre"]').length;
      const sortChips = [
        ...document.querySelectorAll('nav[aria-label="Sort genre lists"] a'),
      ].map((link) => ({
        label: link.textContent?.trim() ?? "",
        href: link.getAttribute("href"),
        current: link.getAttribute("aria-current"),
      }));
      const metas = [...document.querySelectorAll("main [data-rail] li > a > p")].map(
        (meta) => meta.textContent?.trim() ?? "",
      );
      const form = document.querySelector('form[role="search"]');
      return {
        heading: document.querySelector("h1")?.textContent?.trim() ?? "",
        subtitle:
          form?.previousElementSibling?.querySelector("p")?.textContent?.trim() ?? "",
        rails,
        chips,
        genreChips,
        genreNav,
        seasonChips,
        sortChips,
        metas,
        ratios: rails.flatMap((rail) => rail.ratios).filter((ratio) => ratio !== null),
        boxCount: rails.reduce((total, rail) => total + rail.ratios.length, 0),
        boxesHold: rails.every((rail) => rail.ratios.every((ratio) => Math.abs(ratio - 2 / 3) < 0.01)),
        formMethod: form?.getAttribute("method") ?? "",
        formAction: form?.getAttribute("action") ?? "",
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
  }

  const christmasActive = seasonActiveToday("christmas");
  const activeToday = activeSeasonSlugsToday();
  const seasonLabels = { christmas: "Christmas", halloween: "Halloween", valentines: "Valentine’s", summer: "Summer" };
  const browse = await railState("/browse");
  const previewSuffix = christmasActive ? "|Christmas picks" : "";
  const fixedThree = "Popular this week|Films in cinemas soon|Airing this week";

  check(
    "browse shows the three named rails plus an in-season preview when one is open",
    browse.rails.map((rail) => rail.label).join("|") === `${fixedThree}${previewSuffix}`,
    browse.rails.map((rail) => rail.label).join(" / "),
  );
  check(
    "every browse rail renders its titles",
    browse.rails.length === (christmasActive ? 4 : 3) &&
      browse.rails.slice(0, 3).map((rail) => rail.cards).join("/") === "19/12/12" &&
      browse.rails.slice(3).map((rail) => rail.cards).join("/") === (christmasActive ? "6" : "") &&
      browse.rails.every((rail) => rail.cards > 0),
    browse.rails.map((rail) => `${rail.label}:${rail.cards}`).join(" / "),
  );
  check(
    "every browse poster sits in a 2:3 box",
    browse.boxCount > 0 && browse.boxesHold,
    `${browse.boxCount} boxes`,
  );
  check(
    "browse cards link to their title pages",
    browse.rails.reduce((total, rail) => total + rail.hrefs.length, 0) ===
      (christmasActive ? 49 : 43) &&
      browse.rails.every((rail) => rail.hrefs.every((href) => /^\/browse\/(movie|tv)\/\d+$/.test(href))),
    `${browse.rails.reduce((total, rail) => total + rail.hrefs.length, 0)} links`,
  );
  check(
    "only the first rail loads posters eagerly",
    browse.rails[0]?.eager === 4 && browse.rails.slice(1).every((rail) => rail.eager === 0),
    browse.rails.map((rail) => `${rail.eager}`).join(" / "),
  );
  check(
    "a rail is wider than the screen and the page is not",
    browse.rails.every((rail) => rail.scrollWidth > rail.clientWidth) && browse.overflow <= 1,
    `${browse.rails.map((rail) => `${rail.scrollWidth}>${rail.clientWidth}`).join(" / ")}, overflow ${browse.overflow}`,
  );
  check(
    "the third poster is cut off, so the rail reads as a rail",
    (browse.rails[0]?.fullyVisible ?? 0) >= 2 && (browse.rails[0]?.partlyVisible ?? 0) >= 3,
    `${browse.rails[0]?.fullyVisible} whole, ${browse.rails[0]?.partlyVisible} in view`,
  );
  check(
    "browse offers three kinds and marks the current one",
    browse.chips.map((chip) => chip.label).join("|") === "All|Films|Series" &&
      browse.chips.filter((chip) => chip.current === "true").length === 1 &&
      browse.chips[0]?.current === "true",
    browse.chips.map((chip) => `${chip.label}${chip.current ? " (current)" : ""}`).join(" / "),
  );
  check(
    "browse offers only the seasonal collections whose window is open",
    browse.seasonChips.length === activeToday.length &&
      activeToday.every(
        (slug, index) =>
          browse.seasonChips[index]?.label === seasonLabels[slug] &&
          browse.seasonChips[index]?.href === `/browse?season=${slug}` &&
          browse.seasonChips[index]?.current === null,
      ),
    `${browse.seasonChips.map((chip) => `${chip.label}→${chip.href}`).join(" / ") || "(none)"}; active today ${
      activeToday.join(", ") || "(none)"
    }`,
  );
  check(
    "browse search is a plain GET form",
    browse.formMethod === "get" && browse.formAction === "/browse",
    `${browse.formMethod} ${browse.formAction}`,
  );

  // Lane 9, genres, expanded to the universal cuts. The eight rows are seeded,
  // so an empty rail here means the row id in `genres.ts` and `seed.mjs` have
  // drifted apart — the same trap the fixed rows already guard.
  const genrePopular = await railState("/browse?genre=sci-fi");
  check(
    "a genre page draws the universal cuts for both kinds",
    genrePopular.heading === "Sci-Fi" &&
      genrePopular.rails.map((rail) => rail.label).join("|") ===
        "Popular sci-fi films|Popular sci-fi & fantasy series|Top rated sci-fi films|Top rated sci-fi & fantasy series|Hidden gem sci-fi films|Hidden gem sci-fi & fantasy series" &&
      genrePopular.subtitle ===
        "Popular, top rated and hidden gems in sci-fi films and sci-fi & fantasy series.",
    `${genrePopular.heading}: ${genrePopular.rails.map((rail) => rail.label).join(" / ")} — “${genrePopular.subtitle}”`,
  );
  check(
    "the genre rails render their seeded titles without repeating one",
    genrePopular.rails.map((rail) => rail.cards).join("/") === "3/1/3/3/3/3" &&
      (() => {
        const hrefs = genrePopular.rails.flatMap((rail) => rail.hrefs);
        return new Set(hrefs).size === hrefs.length;
      })(),
    genrePopular.rails.map((rail) => `${rail.cards}`).join(" / "),
  );
  check(
    "the genre menu marks the chosen genre and offers the rest",
    genrePopular.genreChips[0]?.label === "All genres" &&
      genrePopular.genreChips.find((chip) => chip.label === "Sci-Fi")?.current === "true" &&
      genrePopular.genreChips.filter((chip) => chip.current === "true").length === 1,
    genrePopular.genreChips
      .map((chip) => `${chip.label}${chip.current ? " (current)" : ""}`)
      .join(" / "),
  );
  check(
    "the genre page has no sort chip row; the cuts are sibling rails",
    genrePopular.sortChips.length === 0,
    genrePopular.sortChips.map((chip) => chip.label).join(" / ") || "(no sort chips)",
  );
  check(
    "a genre card says its genre on the meta line",
    genrePopular.metas.some((meta) => meta.includes("Sci-Fi")),
    genrePopular.metas.join(" / "),
  );

  // The card line is the part a sentence cannot score, so the gate gets the
  // card itself at the width where the meta line is tightest.
  await page.setViewportSize({ width: 375, height: 812 });
  const genreCard = page.locator('main a[href="/browse/movie/438631"]').first();
  await genreCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await genreCard.screenshot({ path: join(EVIDENCE_DIR, "poster-genre-375-dark.png") });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.waitForTimeout(150);
  await genreCard.screenshot({ path: join(EVIDENCE_DIR, "poster-genre-375-light.png") });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  const genreUpcoming = await railState("/browse?genre=sci-fi&sort=upcoming");
  check(
    "the upcoming deep link keeps its narrow two-rail meaning",
    genreUpcoming.rails.map((rail) => rail.label).join("|") ===
      "Sci-fi films coming soon|Sci-fi & fantasy series coming soon" &&
      genreUpcoming.sortChips.length === 0,
    genreUpcoming.rails.map((rail) => rail.label).join(" / "),
  );
  check(
    "the Upcoming rows render their seeded titles",
    genreUpcoming.rails.map((rail) => rail.cards).join("/") === "2/1",
    genreUpcoming.rails.map((rail) => `${rail.cards}`).join(" / "),
  );

  const genreFilms = await railState("/browse?genre=sci-fi&type=films");
  check(
    "the type filter narrows a genre to its one-kind four cuts",
    genreFilms.rails.length === 4 &&
      genreFilms.rails.map((rail) => rail.label).join("|") ===
        "Popular sci-fi films|Top rated sci-fi films|Hidden gem sci-fi films|Sci-fi films coming soon" &&
      genreFilms.rails.map((rail) => rail.cards).join("/") === "3/3/3/2" &&
      genreFilms.subtitle ===
        "Popular, top rated, coming soon and hidden gems in sci-fi films." &&
      genreFilms.chips.find((chip) => chip.label === "Films")?.current === "true" &&
      genreFilms.genreChips.find((chip) => chip.label === "Sci-Fi")?.current === "true",
    `${genreFilms.rails.map((rail) => rail.label).join(" / ")}; ${genreFilms.chips
      .map((chip) => `${chip.label}${chip.current ? " (current)" : ""}`)
      .join(" / ")}`,
  );

  const genreUnknown = await railState("/browse?genre=banana");
  check(
    "an unknown genre falls back to the default page",
    genreUnknown.heading === "Find something to watch" &&
      genreUnknown.rails.length === (christmasActive ? 4 : 3),
    `${genreUnknown.heading}; ${genreUnknown.rails.length} rails`,
  );

  // Seasonal collections: the four rails while the window is open, and a
  // closed-season panel that points back to the lists when it is not. The run's
  // own date picks which state is asserted here; the unit tests pin both.
  //
  // The genre menu's disclosure is read from a genre page, not from the closed
  // seasonal URL: a seasonal page steps the genre menu aside on purpose, and an
  // unseeded genre with no credential yet would render the unconfigured panel.
  await page.goto(`${BASE_URL}/browse?genre=sci-fi`, { waitUntil: "networkidle" });
  const moreGenres = await page.evaluate(() =>
    [...document.querySelectorAll('nav[aria-label="Filter by genre"] details a')].map((link) => ({
      label: link.textContent?.trim() ?? "",
      href: link.getAttribute("href"),
    })),
  );
  check(
    "More genres reaches a non-featured genre",
    moreGenres.some((genre) => genre.label === "History" && genre.href === "/browse?genre=history"),
    moreGenres.map((genre) => `${genre.label}→${genre.href}`).join(" / "),
  );

  const seasonal = await railState("/browse?season=christmas");
  if (christmasActive) {
    check(
      "an in-season collection draws its four rails under the season heading",
      seasonal.heading === "Christmas" &&
        seasonal.subtitle === "Films and series for the festive season." &&
        seasonal.rails.map((rail) => rail.label).join("|") ===
          "Popular Christmas films|Popular Christmas series|Top rated Christmas films|Top rated Christmas series" &&
        seasonal.rails.map((rail) => rail.cards).join("/") === "6/3/3/3",
      `${seasonal.heading}: ${seasonal.rails.map((rail) => `${rail.label}:${rail.cards}`).join(" / ")} — “${seasonal.subtitle}”`,
    );
  } else {
    const offSeason = await page.evaluate(() => ({
      text: document.querySelector("main")?.innerText ?? "",
      rails: document.querySelectorAll("main [data-rail]").length,
      back: [...document.querySelectorAll("main a")].find(
        (link) => link.textContent?.trim() === "Browse everything",
      )?.getAttribute("href"),
    }));
    check(
      "an off-season collection says so and offers the way back",
      seasonal.heading === "Christmas" &&
        seasonal.rails.length === 0 &&
        seasonal.subtitle === "Out of season. Christmas returns on 15 November." &&
        offSeason.text.includes("This collection is out of season.") &&
        offSeason.rails === 0 &&
        offSeason.back === "/browse",
      `${seasonal.heading}; ${offSeason.rails} rails; back ${offSeason.back}; “${seasonal.subtitle}”`,
    );
  }
  check(
    "a seasonal page marks the current season and keeps the genre menu available to switch out",
    (christmasActive
      ? seasonal.seasonChips.filter((chip) => chip.current === "true").length === 1 &&
        seasonal.seasonChips.find((chip) => chip.current === "true")?.label === "Christmas"
      : seasonal.seasonChips.every((chip) => chip.current !== "true")) &&
      seasonal.genreNav === 1 &&
      seasonal.genreChips.length > 0 &&
      seasonal.genreChips.every((chip) => chip.current !== "true"),
    `chips ${seasonal.seasonChips.map((chip) => `${chip.label}${chip.current ? " (current)" : ""}`).join(" / ") || "(none)"}; genre nav ${seasonal.genreNav}`,
  );

  const seasonalFilms = await railState("/browse?season=christmas&type=films");
  check(
    "the kind filter narrows a collection to its film rails",
    seasonalFilms.heading === "Christmas" &&
      seasonalFilms.chips.find((chip) => chip.label === "Films")?.current === "true" &&
      (christmasActive
        ? seasonalFilms.rails.map((rail) => rail.label).join("|") ===
            "Popular Christmas films|Top rated Christmas films" &&
          seasonalFilms.rails.map((rail) => rail.cards).join("/") === "6/3" &&
          seasonalFilms.subtitle === "Christmas films." &&
          seasonalFilms.rails.every((rail) => rail.hrefs.every((href) => href.startsWith("/browse/movie/")))
        : seasonalFilms.rails.length === 0 &&
          seasonalFilms.subtitle === "Out of season. Christmas returns on 15 November."),
    `${seasonalFilms.rails.map((rail) => `${rail.label}:${rail.cards}`).join(" / ") || "(off season)"}; “${seasonalFilms.subtitle}”`,
  );

  // A collection whose window is closed today, whichever one that is, is a live
  // URL with no upstream call: the page explains the window instead of a 404.
  const closedSlug = ["halloween", "valentines", "summer"].find((slug) => !seasonActiveToday(slug));
  const discoverBeforeClosed = tmdbRequests.length;
  await page.goto(`${BASE_URL}/browse?season=${closedSlug}`, { waitUntil: "networkidle" });
  const closedSeason = await page.evaluate(() => ({
    text: document.querySelector("main")?.innerText ?? "",
    rails: document.querySelectorAll("main [data-rail]").length,
    heading: document.querySelector("h1")?.textContent?.trim() ?? "",
    back: [...document.querySelectorAll("main a")].find(
      (link) => link.textContent?.trim() === "Browse everything",
    )?.getAttribute("href"),
  }));
  const discoverAfterClosed = tmdbRequests.length;
  check(
    "an out-of-season collection is a live URL that explains the window and calls TMDB nothing",
    closedSeason.rails === 0 &&
      closedSeason.text.includes("This collection is out of season.") &&
      closedSeason.text.includes("runs from") &&
      closedSeason.back === "/browse" &&
      discoverAfterClosed === discoverBeforeClosed,
    `season ${closedSlug}: ${closedSeason.heading}, ${closedSeason.rails} rails, ${
      discoverAfterClosed - discoverBeforeClosed
    } discover call(s)`,
  );

  await page.goto(`${BASE_URL}/browse?genre=horror&type=series`, { waitUntil: "networkidle" });
  const filmOnly = await page.evaluate(() => ({
    text: document.querySelector("main")?.textContent ?? "",
    rails: document.querySelectorAll("main [data-rail]").length,
    hrefs: [...document.querySelectorAll("main a")].map((link) => link.getAttribute("href")),
  }));
  check(
    "a film-only genre under Series says so instead of drawing an empty rail",
    filmOnly.text.includes("This genre is films only.") &&
      filmOnly.rails === 0 &&
      filmOnly.hrefs.some((href) => href?.includes("genre=horror")),
    `${filmOnly.rails} rails, films link ${filmOnly.hrefs.includes("/browse?type=films&genre=horror")}`,
  );

  await page.goto(`${BASE_URL}/browse/movie/438631`, { waitUntil: "networkidle" });
  const titleGenreLinks = await page.evaluate(() =>
    [...document.querySelectorAll("main article ul li a[data-genre-link]")].map((link) => ({
      label: link.textContent?.trim() ?? "",
      href: link.getAttribute("href"),
    })),
  );
  check(
    "a title's genre chips link to the canonical genre page",
    titleGenreLinks.some(
      (genre) => genre.label === "Science Fiction" && genre.href === "/browse?genre=sci-fi",
    ) &&
      titleGenreLinks.some(
        (genre) => genre.label === "Adventure" && genre.href === "/browse?genre=adventure",
      ),
    titleGenreLinks.map((genre) => `${genre.label}→${genre.href}`).join(" / "),
  );

  const browseShots = await captureMatrix(page, "browse", "on browse", "/browse");
  const genreShots = await captureMatrix(
    page,
    "browse-genre-sci-fi",
    "on a genre page",
    "/browse?genre=sci-fi",
  );
  const genreUpcomingShots = await captureMatrix(
    page,
    "browse-genre-sci-fi-upcoming",
    "on the upcoming genre page",
    "/browse?genre=sci-fi&sort=upcoming",
  );
  const genreFilmsShots = await captureMatrix(
    page,
    "browse-genre-sci-fi-films",
    "on the genre page narrowed to films",
    "/browse?genre=sci-fi&type=films",
  );
  const seasonalShots = await captureMatrix(
    page,
    "browse-season-christmas",
    "on a seasonal collection",
    "/browse?season=christmas",
  );
  const seasonalFilmsShots = await captureMatrix(
    page,
    "browse-season-christmas-films",
    "on a seasonal collection narrowed to films",
    "/browse?season=christmas&type=films",
  );
  const titleGenreShots = await captureMatrix(
    page,
    "title-genres",
    "on a title's genre chips",
    "/browse/movie/438631",
  );

  // A rail scrolls from its own focus, so a keyboard user does not have to enter
  // twenty-four cards to see the twentieth. The ring itself is the keyboard
  // pass's job; this is the scrolling.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse`, { waitUntil: "networkidle" });
  const railFocused = await page.evaluate(() => {
    const rail = document.querySelector('main [data-rail="cinemas"]');
    rail?.focus();
    return { focused: document.activeElement === rail, before: rail?.scrollLeft ?? 0 };
  });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  const railScrolled = await page.evaluate(
    () => document.querySelector('main [data-rail="cinemas"]')?.scrollLeft ?? 0,
  );
  check(
    "a rail scrolls from its own focus",
    railFocused.focused && railScrolled > railFocused.before,
    `focused ${railFocused.focused}, scrollLeft ${railFocused.before} → ${railScrolled}`,
  );

  // The focus-and-scrolled frame, in both themes at one width each: the ring on
  // a big box is the one thing a static rail never shows.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.screenshot({ path: join(EVIDENCE_DIR, "browse-rail-focus-375-dark.png") });
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${BASE_URL}/browse`, { waitUntil: "networkidle" });
  await page
    .waitForSelector('[data-rail-next="cinemas"]', { state: "attached", timeout: 5_000 })
    .catch(() => null);
  const browseArrows = await railArrowState(page, "cinemas");
  check(
    "at 900 a poster rail shows the same forward arrow and disabled back arrow",
    browseArrows.scrollable &&
      browseArrows.prev?.shown === true &&
      browseArrows.next?.shown === true &&
      browseArrows.prev.disabled === true &&
      browseArrows.next.disabled === false,
    JSON.stringify(browseArrows),
  );
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    const rail = document.querySelector('main [data-rail="cinemas"]');
    rail?.focus();
  });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(EVIDENCE_DIR, "browse-rail-focus-900-light.png") });

  const browseBeforeClick = (await railArrowState(page, "cinemas")).scrollLeft;
  await page.click('[data-rail-next="cinemas"]');
  const browseForward = await waitForRailScroll(page, "cinemas", "forward", browseBeforeClick);
  await page.waitForTimeout(500);
  const browseAfterForward = await railArrowState(page, "cinemas");
  check(
    "a poster rail's forward arrow scrolls it",
    browseForward &&
      browseAfterForward.scrollLeft > 1 &&
      browseAfterForward.prev?.disabled === false,
    `scrolled ${browseForward}, scrollLeft ${browseAfterForward.scrollLeft}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "browse-rail-arrows-900-light.png") });

  // The two cuts. The heading and the chips say what changed; the data has to
  // keep the claim, so every card's link is checked against the filter.
  await page.setViewportSize({ width: 375, height: 812 });
  const films = await railState("/browse?type=films");
  const previewFilmsSuffix = christmasActive ? "|Christmas films" : "";
  const previewFilmsCards = christmasActive ? "/6" : "";
  check(
    "the films filter drops the series rail and re-sources the popular one",
    films.rails.map((rail) => rail.label).join("|") ===
      `Popular films this week|Films in cinemas soon${previewFilmsSuffix}` &&
      films.rails.map((rail) => rail.cards).join("/") === `15/12${previewFilmsCards}` &&
      films.rails.every((rail) => rail.hrefs.every((href) => href.startsWith("/browse/movie/"))),
    `${films.rails.length} rails, ${films.rails.map((rail) => `${rail.label}:${rail.hrefs.length} links`).join(" / ")}`,
  );
  check(
    "the films chip is the current one, and its link is the current URL",
    films.chips.filter((chip) => chip.current === "true").length === 1 &&
      films.chips.find((chip) => chip.current === "true")?.href === "/browse?type=films",
    films.chips.map((chip) => `${chip.label}${chip.current ? " (current)" : ""}`).join(" / "),
  );
  const filmsShots = await captureMatrix(page, "browse-films", "on the films filter", "/browse?type=films");

  await page.setViewportSize({ width: 375, height: 812 });
  const series = await railState("/browse?type=series");
  const previewSeriesSuffix = christmasActive ? "|Christmas series" : "";
  const previewSeriesCards = christmasActive ? "/3" : "";
  check(
    "the series filter drops the cinema rail and re-sources the popular one",
    series.rails.map((rail) => rail.label).join("|") ===
      `Popular series this week|Airing this week${previewSeriesSuffix}` &&
      series.rails.map((rail) => rail.cards).join("/") === `12/12${previewSeriesCards}` &&
      series.rails.every((rail) => rail.hrefs.every((href) => href.startsWith("/browse/tv/"))),
    `${series.rails.length} rails, ${series.rails.map((rail) => `${rail.label}:${rail.hrefs.length} links`).join(" / ")}`,
  );
  const seriesShots = await captureMatrix(page, "browse-series", "on the series filter", "/browse?type=series");

  const unknownResponse = await page.goto(`${BASE_URL}/browse?type=banana`, { waitUntil: "networkidle" });
  const unknown = await page.evaluate(() => ({
    rails: [...document.querySelectorAll("main [data-rail]")].map((rail) => rail.getAttribute("data-rail")),
    current: [...document.querySelectorAll('nav[aria-label="Filter by type"] a')]
      .filter((link) => link.getAttribute("aria-current") === "true")
      .map((link) => link.textContent?.trim() ?? ""),
  }));
  check(
    "an edited ?type= renders All instead of 404ing",
    unknownResponse?.status() === 200 &&
      unknown.rails.join("|") ===
        (christmasActive ? "popular|cinemas|airing|season-preview" : "popular|cinemas|airing") &&
      unknown.current.join("") === "All",
    `status ${unknownResponse?.status()}, ${unknown.rails.join(" / ")}, current ${unknown.current.join(" ")}`,
  );

  // Home's search narrows every rail, and a rail with no match leaves rather
  // than standing there empty: one match is one card and one rail.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/?q=dune`, { waitUntil: "networkidle" });
  const narrowed = await page.evaluate(() => ({
    rails: [...document.querySelectorAll("main [data-rail]")].map((rail) => rail.getAttribute("data-rail")),
    cards: [...document.querySelectorAll("main [data-rail] li")].length,
    line: document.querySelector("main")?.textContent?.includes("1 title match “dune”.") ?? false,
    chips: document.querySelectorAll('nav[aria-label="Filter by type"] a').length,
  }));
  check(
    "home's search narrows across every rail and drops the ones that miss",
    narrowed.rails.join("|") === "popular" && narrowed.cards === 1 && narrowed.line && narrowed.chips === 3,
    `${narrowed.rails.join(" / ")} — ${narrowed.cards} cards, line ${narrowed.line}, chips ${narrowed.chips}`,
  );

  // A search that matches nothing is not an empty shelf: the lists are still
  // there behind the query, so the empty panel must not replace them.
  await page.goto(`${BASE_URL}/?q=zzzzz`, { waitUntil: "networkidle" });
  const homeNone = await page.evaluate(() => ({
    line: document.body.innerText.includes("Nothing matches “zzzzz”"),
    rails: document.querySelectorAll("main [data-rail]").length,
    posters: document.querySelectorAll("main img[data-poster-image]").length,
    emptyPanel: /The lists are empty|TMDB fills these lists|lists couldn’t reach TMDB/.test(
      document.body.innerText,
    ),
    subtitle: document.querySelector("main h1 + p")?.textContent?.trim() ?? "",
    clear: [...document.querySelectorAll("main a")].some((link) =>
      link.textContent?.includes("Clear the search"),
    ),
  }));
  check(
    "a home search with no match says so without calling the lists empty",
    homeNone.line &&
      homeNone.rails === 0 &&
      homeNone.posters === 0 &&
      !homeNone.emptyPanel &&
      homeNone.subtitle.startsWith("Popular on TMDB this week") &&
      homeNone.clear,
    `line ${homeNone.line}, rails ${homeNone.rails}, empty panel ${homeNone.emptyPanel}, subtitle “${homeNone.subtitle}”, clear ${homeNone.clear}`,
  );

  // The filter on home's own URL, which is the same component on a different
  // path: two rails, and the Series chip is current.
  const homeSeries = await railState("/?type=series");
  check(
    "home honours the filter on its own URL",
        homeSeries.rails.map((rail) => rail.label).join("|") ===
      "Just added|Popular series this week|Airing this week" &&
      homeSeries.chips.find((chip) => chip.current === "true")?.href === "/?type=series",
    homeSeries.rails.map((rail) => rail.label).join(" / "),
  );
  await page.goto(`${BASE_URL}/?type=films`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.screenshot({ path: join(EVIDENCE_DIR, "shelf-films-375-dark.png"), fullPage: true });

  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${BASE_URL}/?type=films`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.screenshot({ path: join(EVIDENCE_DIR, "shelf-films-900-light.png"), fullPage: true });

  // A title page from the seeded detail payload: no credential and no upstream
  // call, so the layout is what is being photographed.
  const youtubeBeforeTitle = youtubeRequests.length;
  await page.setViewportSize({ width: 375, height: 812 });
  const titleResponse = await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  const title = await page.evaluate(() => {
    const image = document.querySelector("main img[fetchpriority='high']");
    const box = image?.parentElement?.getBoundingClientRect();
    return {
      h1: document.querySelector("h1")?.textContent?.trim() ?? "",
      facts: document.querySelector("main p")?.textContent?.trim() ?? "",
      genres: [...document.querySelectorAll("main article ul li")].map((li) => li.textContent?.trim()),
      poster: box && box.height > 0 ? box.width / box.height : null,
      back: Boolean(document.querySelector('main a[href="/browse"]')),
      text: document.body.innerText,
      trailerHeading: document.querySelector("#trailers")?.textContent?.trim() ?? null,
    };
  });
  const cast = await castState(page);
  const titleTrailers = await trailerState(page);
  await page
    .waitForSelector('[data-rail-next="cast"]', { state: "attached", timeout: 5_000 })
    .catch(() => null);
  const castArrowsAt375 = await railArrowState(page, "cast");
  const titleRails = await titleRailState(page);

  check(
    "a title page names the title, the year and the length",
    titleResponse?.status() === 200 &&
      title.h1 === "Spider-Man: No Way Home" &&
      title.facts.includes("2021") &&
      title.facts.includes("2h 28m"),
    `${title.h1} — ${title.facts}`,
  );
  check(
    "a title page shows genres and cast",
    title.genres.includes("Science Fiction") && title.text.includes("Tom Holland"),
    `${title.genres.length} genres`,
  );
  check(
    "a title page's poster holds 2:3",
    title.poster !== null && Math.abs(title.poster - 2 / 3) < 0.01,
    title.poster === null ? "no poster" : title.poster.toFixed(3),
  );
  check("a title page has a way back to browse", title.back);

  check(
    "cast is a rail of six cards, five proxy photos and one initials fallback",
    cast.cards === 6 &&
      cast.photos.length === 5 &&
      cast.photos.every((src) => src.startsWith("/api/img/")) &&
      cast.names[0] === "Tom Holland" &&
      cast.characters[0] === "Peter Parker" &&
      cast.fallbacks.length === 1 &&
      cast.fallbacks[0].includes("MT"),
    `${cast.cards} cards, ${cast.photos.length} photos, fallback ${JSON.stringify(cast.fallbacks)}`,
  );
  check(
    "every cast card holds a 4:5 box",
    cast.aspects.length === 6 &&
      cast.aspects.every((aspect) => aspect !== null && Math.abs(aspect - 4 / 5) < 0.01),
    cast.aspects.map((aspect) => (aspect === null ? "none" : aspect.toFixed(3))).join(" / "),
  );
  check(
    "the cast rail overflows and its captions share a baseline",
    cast.rail !== null &&
      cast.rail.scrollWidth > cast.rail.clientWidth &&
      cast.metaTops.every((top) => Math.abs(top - cast.metaTops[0]) <= 0.5),
    `${cast.rail?.scrollWidth} > ${cast.rail?.clientWidth}, tops ${cast.metaTops.join("/")}`,
  );
  check(
    "the cast rail's arrows are hidden where swipe is native",
    castArrowsAt375.prev?.shown === false && castArrowsAt375.next?.shown === false,
    `prev ${castArrowsAt375.prev?.shown}, next ${castArrowsAt375.next?.shown}`,
  );
  check(
    "a title page offers three discovery rails, named for what they follow",
    titleRails.present &&
      titleRails.labels.join(" | ") ===
        "More like this | More with Tom Holland | More from Jon Watts",
    titleRails.labels.join(" | "),
  );
  check(
    "every discovery rail draws cards and never links back to the page it is on",
    titleRails.cards.every((cards) => cards > 0) &&
      titleRails.hrefs.every((hrefs) => hrefs.length > 0 && !hrefs.includes("/browse/movie/634649")),
    titleRails.cards.join(" / "),
  );
  check(
    "the trailer list names all three videos, in order, and fetches none yet",
    title.trailerHeading === "Trailers" &&
      titleTrailers.map((video) => video.label).join("|") ===
        "Official Trailer|Official Teaser Trailer|First 10 Minutes" &&
      titleTrailers.every((video) => video.name === "trailer" && video.open === false) &&
      youtubeRequests.length === youtubeBeforeTitle,
    `${titleTrailers.map((video) => video.label).join(" / ")} · requests ${youtubeRequests.length - youtubeBeforeTitle}`,
  );

  // A rail scrolls from its own focus, so a keyboard user does not have to enter
  // every card to reach the sixth. The ring itself is the keyboard pass's job.
  const castRailFocused = await page.evaluate(() => {
    const rail = document.querySelector('[data-rail="cast"]');
    rail?.focus();
    return { focused: document.activeElement === rail, before: rail?.scrollLeft ?? 0 };
  });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  const castRailScrolled = await page.evaluate(
    () => document.querySelector('[data-rail="cast"]')?.scrollLeft ?? 0,
  );
  check(
    "the cast rail scrolls from its own focus",
    castRailFocused.focused && castRailScrolled > castRailFocused.before,
    `focused ${castRailFocused.focused}, scrollLeft ${castRailFocused.before} → ${castRailScrolled}`,
  );

  const titleShots = await captureMatrix(page, "title", "on a title page", "/browse/movie/634649");

  // The title page's two new blocks, close up and in both states. The cast rail
  // is photographed after `settleImages` so the faces are the real proxy bytes,
  // not the empty box before the lazy request starts.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  await page.locator("[data-cast-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-cast-375-dark.png"),
  });
  // The fallback card lives at the end of the rail. Scroll it into view so the
  // evidence shows the initials state, not only the five faces.
  await page.evaluate(() => {
    const rail = document.querySelector('[data-rail="cast"]');
    if (rail) rail.scrollLeft = rail.scrollWidth;
  });
  await page.waitForTimeout(150);
  await page.locator("[data-cast-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-cast-fallback-375-dark.png"),
  });
  await page.locator("[data-trailer-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-trailers-375-dark.png"),
  });
  await shotBlock(page, "[data-title-rails]", "title-rails-375-dark.png");

  // Open the first player. Both network waits are on the requests the disclosure
  // is meant to cause, so "it fetched" and "it painted" are proved by events
  // rather than by elapsed time. The short pause afterwards only lets the frame
  // composite before the screenshot; no assertion depends on it.
  const firstPlayer = page
    .waitForRequest((request) => request.url().includes("/embed/JfVOs4VSpmA"), { timeout: 20_000 })
    .catch(() => null);
  // The iframe request is the player document; the poster is what makes the
  // open state a picture rather than a black box.
  const firstPoster = page
    .waitForRequest((request) => request.url().includes("i.ytimg.com/vi/JfVOs4VSpmA"), { timeout: 20_000 })
    .catch(() => null);
  await page.click('details[data-trailer="JfVOs4VSpmA"] summary');
  const firstRequest = await firstPlayer;
  await firstPoster;
  await page.waitForTimeout(800);
  const afterFirst = await trailerState(page);
  check(
    "opening the first trailer fetches that video and shows one player",
    firstRequest !== null &&
      afterFirst.filter((video) => video.open).length === 1 &&
      afterFirst[0].open &&
      afterFirst[0].src === "https://www.youtube-nocookie.com/embed/JfVOs4VSpmA",
    `${firstRequest?.url() ?? "no request"} · open ${afterFirst.filter((video) => video.open).length}`,
  );
  await page.locator("[data-trailer-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-trailer-open-375-dark.png"),
  });

  // A second video replaces the first: shared `name` is the browser's own
  // accordion, so no player is visible behind the one being watched.
  const secondPlayer = page
    .waitForRequest((request) => request.url().includes("/embed/rt-2cxAiPJk"), { timeout: 20_000 })
    .catch(() => null);
  await page.click('details[data-trailer="rt-2cxAiPJk"] summary');
  const secondRequest = await secondPlayer;
  await page.waitForTimeout(1_200);
  const afterSecond = await trailerState(page);
  check(
    "opening a second trailer closes the first",
    secondRequest !== null &&
      afterSecond.filter((video) => video.open).length === 1 &&
      !afterSecond[0].open &&
      afterSecond[1].open &&
      afterSecond[1].src === "https://www.youtube-nocookie.com/embed/rt-2cxAiPJk",
    `${secondRequest?.url() ?? "no request"} · open ${afterSecond.map((video) => video.open).join(",")}`,
  );
  await page.locator("[data-trailer-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-trailer-second-375-dark.png"),
  });

  // The same two blocks at desktop width in the light theme, so the gate is not
  // scoring a mobile-only design.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await settleImages(page);
  const wideCast = await castState(page);
  check(
    "at 900 the cast rail still overflows, keeps every 4:5 box and one baseline",
    wideCast.cards === 6 &&
      wideCast.aspects.every((aspect) => aspect !== null && Math.abs(aspect - 4 / 5) < 0.01) &&
      wideCast.rail !== null &&
      wideCast.rail.scrollWidth > wideCast.rail.clientWidth &&
      wideCast.metaTops.every((top) => Math.abs(top - wideCast.metaTops[0]) <= 0.5),
    `${wideCast.rail?.scrollWidth} > ${wideCast.rail?.clientWidth}, tops ${wideCast.metaTops.join("/")}`,
  );
  await page.locator("[data-cast-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-cast-900-light.png"),
  });

  // The arrows are the desktop affordance the clipped card only hints at: a
  // forward control at the start, a back control once the rail has moved.
  const castArrows = await railArrowState(page, "cast");
  check(
    "at 900 the cast rail offers a forward arrow and no dead back arrow",
    castArrows.scrollable &&
      castArrows.prev?.shown === true &&
      castArrows.next?.shown === true &&
      castArrows.prev.disabled === true &&
      castArrows.next.disabled === false,
    JSON.stringify(castArrows),
  );
  await page.click('[data-rail-next="cast"]');
  const castForward = await waitForRailScroll(page, "cast", "forward");
  // The scroll begins immediately but the back arrow only enables once the
  // scroll position leaves the start; wait for the state, not a guessed delay.
  await page
    .waitForFunction(
      () => document.querySelector('[data-rail-prev="cast"]')?.disabled === false,
      { timeout: 5_000 },
    )
    .catch(() => null);
  await page.waitForTimeout(400);
  const castAfterForward = await railArrowState(page, "cast");
  check(
    "the cast rail's forward arrow scrolls and enables the back arrow",
    castForward &&
      castAfterForward.scrollLeft > 1 &&
      castAfterForward.prev?.disabled === false &&
      castAfterForward.next?.shown === true,
    `scrolled ${castForward}, scrollLeft ${castAfterForward.scrollLeft}`,
  );
  await page.locator("[data-cast-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-cast-arrows-900-light.png"),
  });
  await page.click('[data-rail-prev="cast"]');
  const castBack = await waitForRailScroll(page, "cast", "back");
  check(
    "the cast rail's back arrow returns to the start",
    castBack,
    `scrollLeft ${(await railArrowState(page, "cast")).scrollLeft}`,
  );

  // The same settle rule as the forward click: the scroll position reaches 0
  // before React has re-disabled the back arrow, and Tab in that gap lands on a
  // control that is about to disappear.
  await page
    .waitForFunction(
      () => document.querySelector('[data-rail-prev="cast"]')?.disabled === true,
      { timeout: 5_000 },
    )
    .catch(() => null);

  // The arrows are visible controls, so one must be a keyboard stop with the
  // same ring as every other control. At the start the disabled back arrow is
  // skipped; Tab from the region lands on the forward arrow.
  await page.evaluate(() => document.querySelector('[data-rail="cast"]')?.focus());
  await page.keyboard.press("Tab");
  const arrowFocus = await page.evaluate(() => {
    const active = document.activeElement;
    const style = active ? getComputedStyle(active) : null;
    return {
      isNext: active?.getAttribute("data-rail-next") === "cast",
      label: active?.getAttribute("aria-label") ?? "",
      outline: style !== null && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0,
    };
  });
  check(
    "the cast rail's forward arrow is a ringed keyboard stop",
    arrowFocus.isNext && arrowFocus.label === "Scroll Cast right" && arrowFocus.outline,
    JSON.stringify(arrowFocus),
  );
  await page.locator("[data-cast-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-cast-arrow-focus-900-light.png"),
  });

  await page.evaluate(() => {
    const rail = document.querySelector('[data-rail="cast"]');
    if (rail) rail.scrollLeft = rail.scrollWidth;
  });
  await page.waitForTimeout(150);
  await page.locator("[data-cast-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-cast-fallback-900-light.png"),
  });
  await page.locator("[data-trailer-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-trailers-900-light.png"),
  });
  await shotBlock(page, "[data-title-rails]", "title-rails-900-light.png");
  const widePlayer = page
    .waitForRequest((request) => request.url().includes("/embed/JfVOs4VSpmA"), { timeout: 20_000 })
    .catch(() => null);
  const widePoster = page
    .waitForRequest((request) => request.url().includes("i.ytimg.com/vi/JfVOs4VSpmA"), { timeout: 20_000 })
    .catch(() => null);
  await page.click('details[data-trailer="JfVOs4VSpmA"] summary');
  const wideRequest = await widePlayer;
  await widePoster;
  await page.waitForTimeout(800);
  const wideOpen = await trailerState(page);
  check(
    "at 900 opening the first trailer fetches it and shows one player",
    wideRequest !== null &&
      wideOpen.filter((video) => video.open).length === 1 &&
      wideOpen[0].open &&
      wideOpen[0].src === "https://www.youtube-nocookie.com/embed/JfVOs4VSpmA",
    `${wideRequest?.url() ?? "no request"} · open ${wideOpen.map((video) => video.open).join(",")}`,
  );
  await page.locator("[data-trailer-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-trailer-open-900-light.png"),
  });

  // One playable video is one control, and it opens directly.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/movie/568124`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const singleTrailers = await trailerState(page);
  check(
    "a title with one video gets one Watch the trailer control",
    singleTrailers.length === 1 &&
      singleTrailers[0].label === "Watch the trailer" &&
      (await page.locator("#trailers").count()) === 0,
    singleTrailers.map((video) => video.label).join(" / "),
  );
  const singlePlayer = page
    .waitForRequest((request) => request.url().includes("/embed/CaimKeDcudo"), { timeout: 20_000 })
    .catch(() => null);
  await page.click('details[data-trailer="CaimKeDcudo"] summary');
  const singleRequest = await singlePlayer;
  await page.waitForTimeout(2_000);
  check(
    "the single control opens its own player",
    singleRequest !== null &&
      (await trailerState(page))[0]?.src === "https://www.youtube-nocookie.com/embed/CaimKeDcudo",
    singleRequest?.url() ?? "no request",
  );
  await page.locator("[data-trailer-section]").screenshot({
    path: join(EVIDENCE_DIR, "title-trailer-single-375-dark.png"),
  });

  // A title with no playable video has no control at all, not a disabled one.
  await page.goto(`${BASE_URL}/browse/movie/438631`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  const noTrailer = {
    section: await page.locator("[data-trailer-section]").count(),
    iframes: await page.locator("main iframe").count(),
  };
  check(
    "a title with no video renders no trailer control",
    noTrailer.section === 0 && noTrailer.iframes === 0,
    JSON.stringify(noTrailer),
  );
  await page.screenshot({
    path: join(EVIDENCE_DIR, "title-no-trailer-375-dark.png"),
    fullPage: true,
  });

  // A route segment someone typed is a styled 404, not the framework's page.
  const badType = await page.goto(`${BASE_URL}/browse/zzz/1`, { waitUntil: "networkidle" });
  check(
    "a title URL with an unknown type is a 404 page",
    badType?.status() === 404 && (await page.locator('h1:has-text("We can’t find that title")').count()) === 1,
    `status ${badType?.status()}`,
  );

  const badId = await page.goto(`${BASE_URL}/browse/movie/abc`, { waitUntil: "networkidle" });
  check(
    "a title URL with a non-numeric id is a 404 page",
    badId?.status() === 404,
    `status ${badId?.status()}`,
  );

  // Requests before any integration exists: the one state whose only next
  // action is Integrations. Shot here, because later in the run both apps exist.
  const unconfiguredShots = await captureMatrix(page, "requests-unconfigured", "on an unconfigured list", "/requests");
  const unconfiguredList = await page.evaluate(() =>
    document.body.innerText.includes("Requests aren’t connected yet."),
  );
  check(
    "an unconfigured list names the missing connection and points at integrations",
    unconfiguredList,
    unconfiguredList ? "card shown" : "card missing",
  );

  // Integrations: the screen that writes the keys, and a connection test whose
  // answer is a sentence. An unreachable port is used so no real arr is needed.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/integrations`, { waitUntil: "networkidle" });

  // Flaw 3: the promise about encrypted keys is a property of the page, so it is
  // said once at the top; and the empty state has one name, not "Current key" on
  // one card and "Saved key" on the other two.
  const copy = await page.evaluate(() => {
    const text = document.body.innerText;
    const count = (needle) => text.split(needle).length - 1;
    return { encrypted: count("encrypted"), current: count("Current key"), saved: count("Saved key") };
  });
  check(
    "the encryption promise is told once on integrations",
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
  const settingsAction = /\/settings\/integrations$/;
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

  await waitForText(page, 'form:has(#radarr-url) p[role="alert"]', "Couldn't reach");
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
  // The stamp is asserted where it can actually fail: after Radarr is saved, a
// typed (unsaved) key must still leave "Not tested yet". Asserting it here would
// pass because no row exists yet, not because of the rehearsal rule.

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
    "the wordmark links home and Admin marks the current area",
    nav.brand === "Requester" && nav.settingsCurrent === "page",
    JSON.stringify(nav),
  );

  const integrationShots = await captureMatrix(
    page,
    "settings-integrations",
    "on integrations",
    "/settings/integrations",
  );

  // ---- The overview before any request exists ----------------------------
  // The first read: is this instance healthy, what has been asked, who can get
  // in. Empty is a state the panel has to design, not one it can leave blank.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const emptyOverview = await page.evaluate(() => {
    const stat = (key) => document.querySelector(`[data-stat="${key}"]`)?.getAttribute("data-value");
    const nav = document.querySelector('nav[aria-label="Administration sections"]');
    const current = nav?.querySelector('[aria-current="page"]');
    return {
      h1: document.querySelector("main h1")?.textContent?.trim() ?? "",
            stats: { week: stat("week"), pending: stat("pending"), ready: stat("ready"), failed: stat("failed") },
      chartEmpty: Boolean(document.querySelector("[data-chart-empty]")),
      chartText: document.querySelector("[data-chart-empty]")?.textContent ?? "",
      ruleText: document.querySelector("[data-status-rule]")?.textContent ?? "",
      attention: document.querySelectorAll("[data-attention-request]").length,
      health: document.querySelector("[data-health]")?.getAttribute("data-tone") ?? null,
      healthText: document.querySelector("[data-health]")?.textContent ?? "",
      current: current?.textContent?.trim() ?? null,
      sections: [...(nav?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href")),
      connected: document.body.innerText.includes("Connected"),
    };
  });
    check(
    "the overview leads with four zero numbers when nothing has been asked",
    emptyOverview.h1 === "Administration" &&
      emptyOverview.stats.week === "0" &&
      emptyOverview.stats.pending === "0" &&
      emptyOverview.stats.ready === "0" &&
      emptyOverview.stats.failed === "0" &&
      emptyOverview.attention === 0,
    `${emptyOverview.h1}: week ${emptyOverview.stats.week}, pending ${emptyOverview.stats.pending}, ready ${emptyOverview.stats.ready}, failed ${emptyOverview.stats.failed}`,
  );
  check(
    "the empty overview draws its designed empty chart, not an axis of nothing",
    emptyOverview.chartEmpty &&
      emptyOverview.chartText.includes("No requests in the last 8 weeks") &&
      emptyOverview.ruleText.includes("No requests yet."),
    emptyOverview.chartText.replace(/\s+/g, " ").trim(),
  );
  check(
    "the section nav names the four active admin routes and marks Overview",
    emptyOverview.sections.join("|") ===
      "/settings|/settings/integrations|/settings/accounts|/settings/vault" &&
      emptyOverview.current === "Overview",
    `${emptyOverview.current}: ${emptyOverview.sections.join(" / ")}`,
  );
  check(
    "the health strip is a past-tense verdict, never a live status",
    emptyOverview.health === "muted" && emptyOverview.healthText.includes("Not configured yet"),
    `${emptyOverview.health}: ${emptyOverview.healthText.replace(/\s+/g, " ").trim()}`,
  );
  check(
    "the overview never says Connected",
    emptyOverview.connected === false,
    emptyOverview.connected ? "found the word" : "absent",
  );

  // Overview's four declared combinations. The populated state is shot later,
  // once requests exist.
  const settingsShots = await captureMatrix(page, "settings", "on the overview", "/settings");

  // ---- Accounts: the panel the /setup copy promises ------------------------
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.goto(`${BASE_URL}/settings/accounts`, { waitUntil: "networkidle" });

  const selfRow = await page.evaluate(() => {
    const row = document.querySelector('[data-account-self="true"]');
    return {
      text: row?.textContent ?? "",
      selects: row?.querySelectorAll("select").length ?? -1,
      ban: [...(row?.querySelectorAll("button") ?? [])].some(
        (button) => (button.textContent ?? "").trim() === "Ban",
      ),
    };
  });
  // This admin is the only admin, which is the one state where the last-admin
  // sentence is reachable: a *different* admin always has the viewer beside them.
  check(
    "your own account is named, offers no controls, and says why the last admin is protected",
    selfRow.text.includes("This is you.") &&
      selfRow.text.includes("last admin") &&
      selfRow.selects === 0 &&
      !selfRow.ban,
    `${selfRow.selects} select(s), ban ${selfRow.ban}, sentence ${selfRow.text.includes("last admin")}`,
  );

  await page.fill("#account-name", "Dana Whitmore");
  await page.fill("#account-email", "dana@example.test");
  await page.fill("#account-password", "dana-password-123");
  await page.click('form:has(#account-name) button[type="submit"]');
  await waitForText(
    page,
    'form:has(#account-name) p[role="status"]',
    "can sign in now with the password you set",
  );

  const createdAccount = await page.evaluate(() => {
    const form = document.querySelector("form:has(#account-name)");
    return {
      message: form?.querySelector('p[role="status"]')?.textContent?.trim() ?? "",
      password: document.querySelector("#account-password")?.value ?? "missing",
      role: document
        .querySelector('[data-account="dana@example.test"]')
        ?.getAttribute("data-account-role"),
    };
  });
  check(
    "creating an account names the person and clears the password",
    createdAccount.message.includes("can sign in now with the password you set") &&
      createdAccount.password === "" &&
      createdAccount.role === "user",
    `${createdAccount.message} / field ${createdAccount.password === "" ? "cleared" : "still filled"}`,
  );

  await page.reload({ waitUntil: "networkidle" });
  const accountState = () =>
    page.evaluate(() => {
      const row = document.querySelector('[data-account="dana@example.test"]');
      return {
        role: row?.getAttribute("data-account-role") ?? null,
        banned: row?.getAttribute("data-account-banned") === "true",
        selects: row?.querySelectorAll("select").length ?? -1,
        text: row?.textContent ?? "",
      };
    });

  const persisted = await accountState();
  check(
    "the new account survives a reload with its role",
    persisted.role === "user" && persisted.banned === false && persisted.text.includes("dana@example.test"),
    `${persisted.role} / ${persisted.text.slice(0, 60)}`,
  );

  const danaSummary = (
    await page.evaluate(
      () => document.querySelector("[data-page-summary]")?.textContent ?? "",
    )
  )
    .replace(/\s+/g, " ")
    .trim();
  check(
    "two accounts are one page, and the control still says how many",
    danaSummary.includes("Showing 1–2 of 2 accounts") &&
      (await page.locator("[data-page-current]").count()) === 0,
    danaSummary || "(no summary)",
  );

  // Promote, then demote: one control, two directions, both persisted.
  await page.selectOption('[data-account="dana@example.test"] select[name="role"]', "admin");
  await page.click('[data-account="dana@example.test"] form:has(select[name="role"]) button[type="submit"]');
  await waitForText(page, '[data-account="dana@example.test"]', "is now an admin.");
  await page.reload({ waitUntil: "networkidle" });
  const promoted = await accountState();
  check(
    "a role change to admin is saved",
    promoted.role === "admin" && promoted.text.includes("Admin"),
    `${promoted.role}`,
  );

  await page.selectOption('[data-account="dana@example.test"] select[name="role"]', "user");
  await page.click('[data-account="dana@example.test"] form:has(select[name="role"]) button[type="submit"]');
  await waitForText(page, '[data-account="dana@example.test"]', "is a user again.");
  await page.reload({ waitUntil: "networkidle" });
  const demoted = await accountState();
  check("and back to user", demoted.role === "user", `${demoted.role}`);

  // Ban is two steps and says what it does before it does it.
  const dana = page.locator('[data-account="dana@example.test"]');
  await dana.getByRole("button", { name: "Ban", exact: true }).click();
  await dana.getByRole("button", { name: "Ban Dana", exact: true }).waitFor({ timeout: 10_000 });
  const confirmText = (await dana.innerText()).replace(/\s+/g, " ");
  check(
    "ban asks first and names the consequence",
    confirmText.includes("will be signed out") && confirmText.includes("can’t sign in until unbanned"),
    confirmText,
  );

  await dana.getByRole("button", { name: "Ban Dana", exact: true }).click();
  await waitForText(page, '[data-account="dana@example.test"]', "is banned and signed out.");
  await page.reload({ waitUntil: "networkidle" });
  const banned = await accountState();
  check(
    "a banned account reads Banned, offers Unban, and no role control",
    banned.banned === true && banned.selects === 0 && banned.text.includes("Unban"),
    `${banned.role}, ${banned.selects} select(s)`,
  );

  await page.locator('[data-account="dana@example.test"]').getByRole("button", { name: "Unban", exact: true }).click();
  await waitForText(page, '[data-account="dana@example.test"]', "can sign in again.");
  await page.reload({ waitUntil: "networkidle" });
  const unbanned = await accountState();
  check(
    "unban restores the account without changing its role",
    unbanned.banned === false && unbanned.role === "user",
    `${unbanned.role}, banned ${unbanned.banned}`,
  );

  // ---- Pagination ----------------------------------------------------------
  // Eleven accounts is two pages at ten. The extra rows go through the real
  // form, so the count, the links and the slice come from the same code path a
  // person uses rather than from a fixture.
  for (let index = 1; index <= 9; index += 1) {
    await page.fill("#account-name", `Extra Person ${index}`);
    await page.fill("#account-email", `extra-${index}@example.test`);
    await page.fill("#account-password", `extra-password-${index}`);
    await page.click('form:has(#account-name) button[type="submit"]');
    // The previous person's sentence is still on screen. Wait for this one's
    // name, or the loop races the write it has just started.
    await waitForText(
      page,
      'form:has(#account-name) p[role="status"]',
      `Extra Person ${index} can sign in now`,
    );
  }

  await page.goto(`${BASE_URL}/settings/accounts`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const firstPage = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="accounts pages"]');
    return {
      cards: document.querySelectorAll("[data-account]").length,
      summary: (document.querySelector("[data-page-summary]")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      current: document.querySelector("[data-page-current]")?.textContent?.trim() ?? null,
      next: nav?.querySelector('a[rel="next"]')?.getAttribute("href") ?? null,
      previous: nav?.querySelector('a[rel="prev"]')?.getAttribute("href") ?? null,
    };
  });
  check(
    "accounts page one shows ten of eleven and links forward",
    firstPage.cards === 10 &&
      firstPage.summary.includes("Showing 1–10 of 11 accounts") &&
      firstPage.current === "Page 1 of 2" &&
      firstPage.next === "/settings/accounts?page=2" &&
      firstPage.previous === null,
    `${firstPage.cards} cards · ${firstPage.summary} · next ${firstPage.next}`,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-accounts-375-dark.png"), fullPage: true });
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-accounts-900-light.png"), fullPage: true });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.goto(`${BASE_URL}/settings/accounts?page=2`, { waitUntil: "networkidle" });
  const secondPage = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="accounts pages"]');
    return {
      cards: document.querySelectorAll("[data-account]").length,
      summary: (document.querySelector("[data-page-summary]")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      current: document.querySelector("[data-page-current]")?.textContent?.trim() ?? null,
      next: nav?.querySelector('a[rel="next"]')?.getAttribute("href") ?? null,
      previous: nav?.querySelector('a[rel="prev"]')?.getAttribute("href") ?? null,
    };
  });
  check(
    "accounts page two shows the last row with a way back",
    secondPage.cards === 1 &&
      secondPage.summary.includes("Showing 11–11 of 11 accounts") &&
      secondPage.current === "Page 2 of 2" &&
      secondPage.previous === "/settings/accounts?page=1" &&
      secondPage.next === null,
    `${secondPage.cards} card · ${secondPage.summary} · prev ${secondPage.previous}`,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-accounts-page2-375-dark.png"), fullPage: true });

  // A typed page beyond the end is the last page, not an empty page.
  await page.goto(`${BASE_URL}/settings/accounts?page=999`, { waitUntil: "networkidle" });
  const clamped = await page.evaluate(
    () => document.querySelector("[data-page-current]")?.textContent?.trim() ?? null,
  );
  check("an out-of-range page is clamped to the last page", clamped === "Page 2 of 2", clamped ?? "(none)");

  // ---- Invitations: the seam, with nothing behind it -----------------------
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/invitations`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const invitations = await page.evaluate(() => ({
    h1: document.querySelector("main h1")?.textContent?.trim() ?? "",
    intro: document.querySelector("main > div > p")?.textContent?.trim() ?? "",
    empty: Boolean(document.querySelector("[data-invitations-empty]")),
    text: document.querySelector("[data-invitations-empty]")?.innerText ?? "",
    forms: document.querySelectorAll("main form").length,
    accountLinks: [...document.querySelectorAll("main a")].filter(
      (link) =>
        link.getAttribute("href") === "/settings/accounts" &&
        (link.textContent ?? "").trim() === "Add an account instead",
    ).length,
    current:
      document.querySelector('nav[aria-label="Administration sections"] [aria-current="page"]')
        ?.textContent?.trim() ?? null,
  }));
  check(
    "invitations states the current rule and stores no token",
    invitations.h1 === "Invitations" &&
      invitations.intro.includes("aren’t built yet") &&
      invitations.empty &&
      invitations.text.includes("No invitations.") &&
      invitations.text.includes("stores no") &&
      invitations.forms === 0 &&
      invitations.accountLinks === 1 &&
      invitations.current === null,
    `${invitations.h1}: ${invitations.forms} form(s), ${invitations.accountLinks} account link(s), current ${invitations.current}`,
  );
  const invitationShots = await captureMatrix(
    page,
    "settings-invitations",
    "on invitations",
    "/settings/invitations",
  );

  // ---- Instance -----------------------------------------------------------
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const instanceRows = await page.evaluate(() =>
    [...document.querySelectorAll("main dl > div")].map((row) =>
      (row.textContent ?? "").replace(/\s+/g, " ").trim(),
    ),
  );
  check(
    "the instance block names version, database and schema",
    instanceRows.some((row) => row.startsWith("Version") && row.includes("verify")) &&
      instanceRows.some((row) => row.startsWith("Database") && row.includes("requester.db")) &&
      instanceRows.some((row) => row.startsWith("Schema") && /Current \(\d+ of \d+ migrations\)/.test(row)),
    instanceRows.join(" / "),
  );
  check(
    "the instance block names update availability without an action",
    instanceRows.some((row) => row.startsWith("Update") && /Up to date · checked /.test(row)),
    instanceRows.find((row) => row.startsWith("Update")) ?? "(no row)",
  );

  // ---- Update availability ------------------------------------------------
  // Every navigation since the first overview render was inside the freshness
  // window, so one check should have covered all of them.
  const callsBeforeReload = updateStub.calls.length;
  await page.reload({ waitUntil: "networkidle" });
  check(
    "a reload inside the freshness window does not check the feed again",
    updateStub.calls.length === callsBeforeReload,
    `${callsBeforeReload} then ${updateStub.calls.length} calls`,
  );

  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  updateStub.configure({ version: "9.9.9" });
  const beforeAvailable = updateStub.calls.length;
  await page.click('main dl button:has-text("Check now")');
  await waitForText(page, "[data-update-line]", "v9.9.9 available");
  check(
    "Check now names a newer release in place",
    updateStub.calls.length === beforeAvailable + 1,
    `${updateStub.calls.length - beforeAvailable} call(s)`,
  );

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-update-375-dark.png"), fullPage: true });

  updateStub.configure({ fail: true });
  const beforeFailed = updateStub.calls.length;
  await page.click('main dl button:has-text("Check now")');
  await waitForText(page, "[data-update-line]", "Last check failed");
  const failedUpdate = await page.evaluate(() => {
    const line = document.querySelector("[data-update-line]");
    const cell = line?.closest("dd");
    return {
      text: (line?.textContent ?? "").trim(),
      danger: cell?.classList.contains("text-danger") ?? false,
    };
  });
  check(
    "a failed update check says so without the danger tone",
    failedUpdate.text.includes("Last check failed") && failedUpdate.danger === false,
    `${failedUpdate.text}${failedUpdate.danger ? " (danger)" : ""}`,
  );

  const callsAfterFailure = updateStub.calls.length;
  check(
    "the failed check was the one attempted",
    callsAfterFailure === beforeFailed + 1,
    `${callsAfterFailure - beforeFailed} call(s)`,
  );
  await page.reload({ waitUntil: "networkidle" });
  const reloadedFailure = await page.evaluate(
    () => document.querySelector("[data-update-line]")?.textContent ?? "",
  );
  check(
    "a failed check is stamped: a reload keeps it and does not retry",
    reloadedFailure.includes("Last check failed") && updateStub.calls.length === callsAfterFailure,
    `${reloadedFailure.includes("Last check failed") ? "kept" : "lost"}, ${updateStub.calls.length} calls`,
  );

  updateStub.configure({ fail: false, version: "0.1.0-verify" });
  const beforeRestored = updateStub.calls.length;
  await page.click('main dl button:has-text("Check now")');
  await waitForText(page, "[data-update-line]", "Up to date");
  check(
    "restoring the feed returns the row to up to date",
    updateStub.calls.length === beforeRestored + 1,
    `${updateStub.calls.length - beforeRestored} call(s)`,
  );

  // The thesis promises "keys masked after paste", and every shot so far only
  // shows the unset state. Save a correctly shaped key and look at what comes back.
  // Radarr, not TMDB, so the shelf snapshot the wall evidence came from survives.
  const radarrKey = "0123456789abcdef0123456789abcdef";
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/integrations`, { waitUntil: "networkidle" });
  // The stub, not the LAN address the old capture wrote: the title page's chip
  // is the first surface that opens a socket while a screenshot is being taken.
  await page.fill("#radarr-url", radarrStub.url);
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

  // The stamp: a saved-row test is remembered in the past tense, and a save
  // clears it because it described the row that was just replaced. A typed key
  // is a rehearsal and must leave the line alone.
  const radarrCardText = () =>
    page.evaluate(
      () => document.querySelector("form:has(#radarr-url)")?.parentElement?.textContent ?? "",
    );
  const runRadarrTest = async () => {
    await page.click('form:has(#radarr-url) button[value="test"]');
    await waitForText(page, 'form:has(#radarr-url) p[role="status"]', "answered");
    await page.reload({ waitUntil: "networkidle" });
    return radarrCardText();
  };

  const stamped = await runRadarrTest();
  check(
    "a test of the saved row leaves a past-tense stamp with the version",
    /Last check passed · v\d+\.\d+\.\d+ · just now/.test(stamped),
    stamped.includes("Last check") ? "stamp present" : "no stamp",
  );

  await page.click('form:has(#radarr-url) button[value="save"]');
  await waitForText(page, 'form:has(#radarr-url) p[role="status"]', "settings saved.");
  await page.reload({ waitUntil: "networkidle" });
  const cleared = await radarrCardText();
  check(
    "saving the integration clears the stamp it invalidated",
    cleared.includes("Not tested yet") && !cleared.includes("Last check"),
    cleared.includes("Last check") ? "stamp survived" : "cleared",
  );

  await page.fill("#radarr-secret", "typed-but-unsaved-key");
  const typedTest = await runRadarrTest();
  check(
    "a test with a typed key does not stamp the saved row",
    typedTest.includes("Not tested yet") && !typedTest.includes("Last check"),
    typedTest.includes("Last check") ? "stamp appeared" : "no stamp",
  );

  // Leave a real stamp on screen for the saved-key shots below.
  const restamped = await runRadarrTest();
  check("the saved-row stamp returns on a real test", /Last check passed/.test(restamped), "stamp present");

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

  // A failed test is a persisted state too, and it must not read like the neutral
  // "Current key" label above it. Point Radarr at a closed port and save — which
  // clears the stamp — then test the stored row with the key field left blank.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.fill("#radarr-url", "http://127.0.0.1:1");
  await page.click('form:has(#radarr-url) button[value="save"]');
  await waitForText(page, 'form:has(#radarr-url) p[role="status"]', "settings saved.");
  await page.click('form:has(#radarr-url) button[value="test"]');
  await page.waitForFunction(
    () => {
      const card = document.querySelector('form:has(#radarr-url)')?.parentElement;
      return /Couldn.t reach/.test(card?.textContent ?? "");
    },
    undefined,
    { timeout: 20_000 },
  );
  await page.reload({ waitUntil: "networkidle" });
  const failedStamp = await page.evaluate(() => {
    const card = document.querySelector('form:has(#radarr-url)')?.parentElement;
    const line = [...(card?.querySelectorAll("p") ?? [])].find((p) =>
      (p.textContent ?? "").includes("Last check"),
    );
    return { text: (line?.textContent ?? "").trim(), danger: line?.classList.contains("text-danger") };
  });
  check(
    "a failed stored-row test keeps the past tense and takes the danger tone",
    failedStamp.text.includes("Last check failed") && failedStamp.danger === true,
    `${failedStamp.text || "(no line)"}${failedStamp.danger ? "" : " (no tone)"}`,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "settings-stamp-failed-375-dark.png"), fullPage: true });

  // The overview reads the same stamp: a failed check is the verdict, in the
  // past tense, not a live status.
  await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
  const failedHealth = await page.evaluate(() => ({
    tone: document.querySelector("[data-health]")?.getAttribute("data-tone") ?? null,
    text: (document.querySelector("[data-health]")?.textContent ?? "").replace(/\s+/g, " ").trim(),
  }));
  check(
    "a failed stamp turns the overview verdict to needs attention",
    failedHealth.tone === "danger" &&
      failedHealth.text.includes("Needs attention") &&
      failedHealth.text.includes("Radarr’s last check failed"),
    `${failedHealth.tone}: ${failedHealth.text.slice(0, 90)}`,
  );
  await page.goto(`${BASE_URL}/settings/integrations`, { waitUntil: "networkidle" });

  // Put the stub back: the flows below depend on Radarr answering.
  await page.fill("#radarr-url", radarrStub.url);
  await page.click('form:has(#radarr-url) button[value="save"]');
  await waitForText(page, 'form:has(#radarr-url) p[role="status"]', "settings saved.");
  const restoredStamp = await runRadarrTest();
  check(
    "the stamp reads passed again once the address is restored",
    /Last check passed/.test(restoredStamp),
    "stamp present",
  );

  // Sonarr too: the setup step below offers a card per configured app, and a
  // series request is the one path that uses the second app.
  const sonarrKey = "fedcba9876543210fedcba9876543210";
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/integrations`, { waitUntil: "networkidle" });
  await page.fill("#sonarr-url", sonarrStub.url);
  await page.fill("#sonarr-secret", sonarrKey);
  await page.click('form:has(#sonarr-url) button[value="save"]');
  await page.waitForSelector('form:has(#sonarr-url) p[role="status"]', { timeout: 20_000 });
  await page.reload({ waitUntil: "networkidle" });
  const masks = await page.evaluate(() => {
    const maskFor = (id) =>
      document.querySelector(`form:has(#${id})`)?.parentElement?.textContent?.match(/••••\w{4}/)?.[0] ?? "";
    return { radarr: maskFor("radarr-url"), sonarr: maskFor("sonarr-url") };
  });
  check(
    "both integrations are saved and shown masked to their last four",
    masks.radarr.endsWith(radarrKey.slice(-4)) && masks.sonarr.endsWith(sonarrKey.slice(-4)),
    `${masks.radarr} / ${masks.sonarr}`,
  );

  // ---- Lane 2: the request surface -----------------------------------------

  // The setup step. Both integrations exist and neither has a pair, so the page
  // shows the form and reads the option lists from the stubs — the one moment
  // this SQLite-only page is allowed to open a socket.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/requests`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const setup = await page.evaluate(() => {
    const forms = [...document.querySelectorAll("main form")].map((form) => {
      const selects = [...form.querySelectorAll("select")];
      return {
        type: form.querySelector('input[name="type"]')?.value ?? "",
        profiles: [...(selects[0]?.options ?? [])].map((option) => option.textContent?.trim() ?? ""),
        folders: [...(selects[1]?.options ?? [])].map((option) => option.textContent?.trim() ?? ""),
      };
    });
    return {
      heading: document.querySelector("main h1")?.textContent?.trim() ?? "",
      forms,
      empty: document.body.innerText.includes("Find a film or a series, and ask for it from its page"),
    };
  });
  check(
    "requests with no defaults offers one setup card per connected app",
    setup.heading === "Requests" &&
      setup.forms.map((form) => form.type).join("|") === "radarr|sonarr" &&
      setup.forms[0]?.profiles.includes("HD-1080p") &&
      setup.forms[0]?.folders.some((folder) => folder.startsWith("/storage/Movies ")) &&
      setup.forms[1]?.folders.some((folder) => folder.startsWith("/storage/TvShows ")),
    `${setup.forms.length} cards: ${setup.forms.map((form) => form.type).join(", ")}`,
  );
  check(
    "the setup form reads profiles and folders from each app",
    radarrStub.calls.some((call) => call.includes("/qualityprofile")) &&
      radarrStub.calls.some((call) => call.includes("/rootfolder")) &&
      sonarrStub.calls.some((call) => call.includes("/qualityprofile")) &&
      sonarrStub.calls.some((call) => call.includes("/rootfolder")),
    `${radarrStub.calls.length} radarr, ${sonarrStub.calls.length} sonarr calls`,
  );
  const requestsSetupShots = await captureMatrix(page, "requests-setup", "on the setup step", "/requests");
  const setupStops = await keyboardPass(page, "/requests");

  // The chip's unset state, on the page where a person meets it: one sentence,
  // and a way to the fix for the admin who can act on it.
  await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const unsetChip = await chipState(page);
  check(
    "with no pair chosen the chip names the missing step and links an admin to it",
    unsetChip !== null &&
      unsetChip.text.includes("Requests aren’t set up yet.") &&
      unsetChip.text.includes("Choose a quality profile and folder on Requests") &&
      unsetChip.links.includes("/requests") &&
      unsetChip.accentControls === 0,
    unsetChip?.text.replace(/\n/g, " / "),
  );
  const unsetShots = await captureMatrix(page, "requests-unset", "on the unset chip", "/browse/movie/634649");

  // Choose the pair through the form, the way an admin does. A fresh load between
  // the two saves: saving one re-renders the page, and a select filled during
  // that transition belongs to the DOM that is being replaced.
  await page.goto(`${BASE_URL}/requests`, { waitUntil: "networkidle" });
  await page.selectOption("#radarr-profile", "7");
  await page.selectOption("#radarr-folder", "/storage/Movies");
  await page.click('form:has(#radarr-profile) button[type="submit"]');
  const radarrSaved = await page.waitForSelector(
    'form:has(#radarr-profile) p[role="status"], form:has(#radarr-profile) p[role="alert"]',
    { timeout: 20_000 },
  );
  const radarrMessage = (await radarrSaved.textContent())?.trim() ?? "";

  await page.goto(`${BASE_URL}/requests`, { waitUntil: "networkidle" });
  await page.selectOption("#sonarr-profile", "4");
  await page.selectOption("#sonarr-folder", "/storage/TvShows");
  await page.click('form:has(#sonarr-profile) button[type="submit"]');
  // The second save is the one that finishes setup, so the form it answered from
  // is replaced by the page's summary — the message is asserted below, on the
  // page that is actually left behind.
  const sonarrSaved = await page
    .waitForFunction(() => document.body.innerText.includes("Saving to"), { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);

  check(
    "the setup step confirms for each app",
    radarrMessage.includes("Radarr requests are set up") && sonarrSaved,
    `${radarrMessage} / ${sonarrSaved ? "Sonarr saved" : "no confirmation"}`,
  );

  await page.goto(`${BASE_URL}/requests`, { waitUntil: "networkidle" });
  const paired = await page.evaluate(() => ({
    text: document.body.innerText,
    forms: document.querySelectorAll("main form").length,
    empty: document.body.innerText.includes("Find a film or a series, and ask for it from its page"),
  }));
  check(
    "the chosen pair is saved, shown once, and the form is gone",
    paired.forms === 0 &&
      paired.text.includes("Saving to") &&
      paired.text.includes("Radarr /storage/Movies") &&
      paired.text.includes("Sonarr /storage/TvShows") &&
      paired.empty,
    `${paired.forms} forms; pair visible ${paired.text.includes("Saving to")}`,
  );
  const requestsEmptyShots = await captureMatrix(page, "requests-empty", "on the empty list", "/requests");
  const emptyStops = await keyboardPass(page, "/requests");

  // ---- Lane 10: the media vault ---------------------------------------------

  // The inventory is already in SQLite from the Plex sync above; Sonarr has a
  // library but no snapshot yet. Refresh is the one control that may open a
  // socket, so it is the proof that the page render does not.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/vault`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const vaultBefore = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      sonarrUnchecked: text.includes("Sonarr hasn’t been checked yet"),
      untrackedUnchecked: text.includes("Sonarr hasn’t been checked yet. Refresh once"),
      tabs: [...document.querySelectorAll('nav[aria-label="Administration sections"] a')].map(
        (link) => link.getAttribute("href"),
      ),
    };
  });
  check(
    "the vault says Sonarr has not been checked rather than inventing an answer",
    vaultBefore.sonarrUnchecked && vaultBefore.untrackedUnchecked,
    `on-air ${vaultBefore.sonarrUnchecked}, comparison ${vaultBefore.untrackedUnchecked}`,
  );
  check(
    "the vault tab strip keeps the four active admin routes",
    vaultBefore.tabs.join("|") ===
      "/settings|/settings/integrations|/settings/accounts|/settings/vault",
    vaultBefore.tabs.join(" / "),
  );

  const plexCallsBeforeRefresh = plexStub.calls.length;
  const sonarrCallsBeforeRefresh = sonarrStub.calls.length;
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.waitForFunction(() => document.body.innerText.includes("Sonarr reported"), {
    timeout: 20_000,
  });
  check(
    "Refresh reads Plex and Sonarr, and the answer names both",
    plexStub.calls.length > plexCallsBeforeRefresh &&
      sonarrStub.calls.length > sonarrCallsBeforeRefresh,
    `${plexStub.calls.length - plexCallsBeforeRefresh} plex, ${sonarrStub.calls.length - sonarrCallsBeforeRefresh} sonarr`,
  );

  await page.reload({ waitUntil: "networkidle" });
  const vault = await page.evaluate(() => {
    const stat = (marker) =>
      Number(document.querySelector(`[data-stat="${marker}"]`)?.getAttribute("data-value") ?? -1);
    const bars = (section) =>
      [...document.querySelectorAll(`[data-vault-section="${section}"] li[data-bar-label]`)].map(
        (row) => ({
          label: row.getAttribute("data-bar-label"),
          value: Number(row.getAttribute("data-bar-value")),
          detail: row.querySelector("span.tabular-nums")?.textContent?.trim() ?? "",
          width: row.querySelector("span[style]")?.getAttribute("style") ?? "",
        }),
      );
    return {
      counts: {
        films: stat("films"),
        series: stat("series"),
        episodes: stat("episodes"),
        plays: stat("plays"),
      },
      genres: bars("genres"),
      popular: bars("popular"),
      continuing: document.querySelector("[data-vault-continuing]")?.textContent?.trim() ?? "",
      nextLabel: [...document.querySelectorAll("h3")].some(
        (heading) => heading.textContent?.trim() === "Next episodes",
      ),
      nextEpisodes: document.querySelector("[data-vault-next-episodes]")?.textContent ?? "",
      untrackedCount: document.querySelector("[data-vault-untracked-count]")?.textContent?.trim() ?? "",
      untracked: [...document.querySelectorAll("[data-vault-untracked] a")].map((link) => ({
        text: link.textContent?.trim() ?? "",
        href: link.getAttribute("href"),
      })),
      recent: document.querySelectorAll("[data-vault-recent] li").length,
      text: document.body.innerText,
      tabs: [...document.querySelectorAll('nav[aria-label="Administration sections"] a')].map(
        (link) => link.getAttribute("href"),
      ),
    };
  });

  check(
    "the vault counts the matched films, series and episodes, and the week's plays",
    vault.counts.films === 1 &&
      vault.counts.series === 2 &&
      vault.counts.episodes === 3 &&
      vault.counts.plays === 9,
    JSON.stringify(vault.counts),
  );
  check(
    "the genre breakdown leads with Drama across both kinds, with a real bar",
    vault.genres[0]?.label === "Drama" &&
      vault.genres[0]?.value === 3 &&
      vault.genres[0]?.detail.includes("1 film") &&
      vault.genres[0]?.detail.includes("2 series") &&
      /%$/.test(vault.genres[0]?.width ?? ""),
    `${vault.genres[0]?.label} ${vault.genres[0]?.value} (${vault.genres[0]?.detail}); ${vault.genres[0]?.width}`,
  );
  check(
    "on air labels its next-episode list and reports the continuing series",
    vault.continuing === "1 series still airing" &&
      vault.nextLabel &&
      vault.nextEpisodes.includes("One Piece") &&
      vault.nextEpisodes.includes("S1E4"),
    `${vault.continuing} · label ${vault.nextLabel} · ${vault.nextEpisodes.replace(/\s+/g, " ").trim().slice(0, 80)}`,
  );
  check(
    "popular this week names the most-played title and its count",
    vault.popular[0]?.label === "Breaking Bad" &&
      vault.popular[0]?.value === 4 &&
      vault.popular[0]?.detail.includes("4 plays"),
    `${vault.popular[0]?.label} ${vault.popular[0]?.value} (${vault.popular[0]?.detail})`,
  );
  check(
    "the vault lists the Plex series Sonarr is not tracking, and links it",
    vault.untrackedCount.includes("1 series is") &&
      vault.untracked.length === 1 &&
      vault.untracked[0]?.text === "Breaking Bad" &&
      vault.untracked[0]?.href === "/browse/tv/1396",
    `${vault.untrackedCount} → ${vault.untracked.map((row) => `${row.text} ${row.href}`).join(" / ")}`,
  );
  check(
    "recently added lists the three stamped titles and not the unstamped one",
    vault.recent === 3 && !vault.text.includes("A Local Home Video"),
    `${vault.recent} rows`,
  );
  check(
    "the vault says where each fact came from",
    vault.text.includes("Genres and play counts come from Plex") &&
      vault.text.includes("airing status comes from Sonarr"),
    "attribution present",
  );

  const plexCallsAfterRefresh = plexStub.calls.length;
  const sonarrCallsAfterRefresh = sonarrStub.calls.length;
  await page.reload({ waitUntil: "networkidle" });
  check(
    "a vault render opens no Plex or Sonarr socket",
    plexStub.calls.length === plexCallsAfterRefresh &&
      sonarrStub.calls.length === sonarrCallsAfterRefresh,
    `${plexStub.calls.length - plexCallsAfterRefresh} plex, ${sonarrStub.calls.length - sonarrCallsAfterRefresh} sonarr`,
  );

  const vaultShots = await captureMatrix(page, "vault", "on the media vault", "/settings/vault");

  // The ask state, then the flip. The stub holds the POST so the busy word has a
  // moment of its own; every measurement is of the painted box.
  radarrStub.configure({
    movies: { 634649: { title: "Spider-Man: No Way Home" }, 566525: { title: "Shang-Chi" } },
  });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const ask = await chipState(page);
  check(
    "a title nobody has asked for offers the action, and it is the only filled element",
    ask !== null &&
      ask.label === "Ask for it" &&
      ask.tag === "button" &&
      ask.accentControls === 1 &&
      ask.afterFacts &&
      ask.beforeTagline,
    `${ask?.label} · ${ask?.accentControls} filled control(s) · facts above ${ask?.afterFacts} · tagline below ${ask?.beforeTagline}`,
  );

  const askShots = await captureMatrix(page, "title-ask", "on the ask chip", "/browse/movie/634649");

  // The four title shots that existed before this lane keep their filenames;
  // the ask state is what they were always photographing.
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      cpSync(
        join(EVIDENCE_DIR, `title-ask-${width}-${theme}.png`),
        join(EVIDENCE_DIR, `title-${width}-${theme}.png`),
      );
    }
  }

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  const beforeFlip = await chipState(page);
  await page.click("[data-request-control] button");
  const sawBusy = await page
    .waitForFunction(
      () => document.querySelector("[data-request-control] button")?.getAttribute("aria-busy") === "true",
      { timeout: 5_000 },
    )
    .then(() => true)
    .catch(() => false);
  const duringFlip = await chipState(page);
  await page.screenshot({ path: join(EVIDENCE_DIR, "title-busy-375-dark.png"), fullPage: true });
  const flipped = await waitForChip(page, "On its way");
  const afterFlip = await chipState(page);

  check(
    "the busy word renders in place, in the same box, while the request is sent",
    sawBusy &&
      duringFlip !== null &&
      duringFlip.label === "Asking…" &&
      duringFlip.busy === "true" &&
      duringFlip.tag === "button",
    `${duringFlip?.label} / aria-busy ${duringFlip?.busy}`,
  );
  check(
    "the chip flips to On its way and its box holds its width to within 1px",
    flipped &&
      afterFlip !== null &&
      afterFlip.label === "On its way" &&
      Math.abs(afterFlip.width - beforeFlip.width) <= 1 &&
      Math.abs(duringFlip.width - beforeFlip.width) <= 1,
    `“${afterFlip?.label}” · before ${beforeFlip?.width}px, during ${duringFlip?.width}px, after ${afterFlip?.width}px`,
  );
  check(
    "after the flip the chip is inert, is not the filled element, and has the focus",
    afterFlip !== null &&
      afterFlip.tag === "p" &&
      afterFlip.accentControls === 0 &&
      afterFlip.focused,
    `tag ${afterFlip?.tag}, filled controls ${afterFlip?.accentControls}, focused ${afterFlip?.focused}`,
  );
  check(
    "the flip is announced: the word lands in a polite live region",
    afterFlip !== null &&
      afterFlip.role === "status" &&
      afterFlip.live === "polite" &&
      afterFlip.label === "On its way",
    `role ${afterFlip?.role || "none"}, aria-live ${afterFlip?.live || "none"}, “${afterFlip?.label ?? ""}”`,
  );
  check(
    "the tap reached arr: the stub saw the lookup, the POST and the read-back",
    radarrStub.calls.some((call) => call.startsWith("GET /api/v3/movie/lookup")) &&
      radarrStub.calls.some((call) => call.startsWith("POST /api/v3/movie")) &&
      radarrStub.calls.some((call) => call.startsWith("GET /api/v3/movie?tmdbId=")),
    radarrStub.calls.filter((call) => call.includes("/movie")).join(" / "),
  );
  check(
    "the chip never says released or ended",
    !["released", "ended"].some((word) => (afterFlip?.label ?? "").toLowerCase().includes(word)),
    afterFlip?.label,
  );

  // The same flip at 900: the box holds there too, and the tap creates exactly
  // one arr record — the stub's library is the witness.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${BASE_URL}/browse/movie/566525`, { waitUntil: "networkidle" });
  const before900 = await chipState(page);
  await page.click("[data-request-control] button");
  const sawBusy900 = await page
    .waitForFunction(
      () => document.querySelector("[data-request-control] button")?.getAttribute("aria-busy") === "true",
      { timeout: 5_000 },
    )
    .then(() => true)
    .catch(() => false);
  const during900 = await chipState(page);
  const flipped900 = await waitForChip(page, "On its way", 20_000);
  const after900 = await chipState(page);
  check(
    "the flip holds its box at 900 too, before, during and after the tap",
    flipped900 &&
      sawBusy900 &&
      after900 !== null &&
      during900 !== null &&
      Math.abs(after900.width - before900.width) <= 1 &&
      Math.abs(during900.width - before900.width) <= 1 &&
      after900.tag === "p",
    `“${after900?.label}” · before ${before900?.width}px, during ${during900?.width}px, after ${after900?.width}px`,
  );

  // The proactive probe: a title nobody here has asked for, but Radarr already
  // tracks. The server has no row, so it paints "Ask for it"; one after-paint
  // probe turns the chip into "Already in Radarr" without a tap. The same row,
  // once written, is what makes the poster card say "In Radarr" with no socket.
  radarrStub.configure({
    movies: {
      438631: { arrId: 7200, inLibrary: true, hasFile: false, queued: false, title: "Dune" },
    },
  });

  const probeCallsBefore = radarrStub.calls.length;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/movie/438631`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  const probed = await waitForChip(page, "Already in Radarr");
  const probedChip = await chipState(page);
  check(
    "a title Radarr already tracks says so after one probe, without a tap",
    probed &&
      probedChip !== null &&
      probedChip.label === "Already in Radarr" &&
      probedChip.tag === "p" &&
      probedChip.accentControls === 0,
    `${probedChip?.label} on ${probedChip?.tag} · ${probedChip?.accentControls} filled control(s)`,
  );
  const probeCalls = radarrStub.calls.slice(probeCallsBefore);
  check(
    "the probe asked the library directly and never added anything",
    probeCalls.some((call) => call.startsWith("GET /api/v3/movie?tmdbId=438631")) &&
      !probeCalls.some((call) => call.startsWith("POST")),
    probeCalls.join(" / ") || "no arr call",
  );

  const inArrShots = await captureMatrix(
    page,
    "title-in-arr",
    "on the already-in-arr chip",
    "/browse/movie/438631",
  );

  // The card's half of the same fact. The row the probe wrote carries the arr
  // id, so the shelf reads it from SQLite: no per-title socket during a render.
  const cardCallsBefore = radarrStub.calls.length;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const inArrCard = page.locator('main a[href="/browse/movie/438631"]').first();
  await inArrCard.scrollIntoViewIfNeeded();
  const inArrTag = await inArrCard.evaluate((node) => {
    const pill = node.querySelector("[data-arr-presence]");
    return pill
      ? { text: pill.textContent?.trim() ?? "", kind: pill.getAttribute("data-arr-presence") }
      : null;
  });
  check(
    "a poster card names the app that already tracks the title",
    inArrTag?.text === "In Radarr" && inArrTag?.kind === "radarr",
    `${inArrTag?.text ?? "(no tag)"} · ${inArrTag?.kind ?? "none"}`,
  );
  check(
    "the card read SQLite instead of probing the title again",
    !radarrStub.calls.slice(cardCallsBefore).some((call) => call.includes("tmdbId=438631")),
    radarrStub.calls.slice(cardCallsBefore).join(" / ") || "no arr call",
  );
  await page.waitForTimeout(150);
  await inArrCard.screenshot({ path: join(EVIDENCE_DIR, "poster-in-arr-375-dark.png") });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.waitForTimeout(150);
  await inArrCard.screenshot({ path: join(EVIDENCE_DIR, "poster-in-arr-375-light.png") });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  // Four states and a series, seeded the way the store writes them; each title's
  // page reads its word back from the stub. `checked_at` starts null so the first
  // visit is the one that proves the refresh path.
  const hours = 60 * 60_000;
  clearRequests({ dbPath: DB_PATH });
  const seededRequests = seedRequests({
    dbPath: DB_PATH,
    requestedBy: readAdminUserId({ dbPath: DB_PATH }),
    rows: [
      { id: "r-series", mediaType: "tv", tmdbId: 84773, arrId: 3001, status: "requested", createdAt: new Date(Date.now() - 60_000) },
      { id: "r-requested", mediaType: "movie", tmdbId: 568124, arrId: 7001, status: "requested", createdAt: new Date(Date.now() - 5 * 60_000) },
            { id: "r-downloading", mediaType: "movie", tmdbId: 438631, arrId: 7002, status: "requested", createdAt: new Date(Date.now() - 2 * hours) },
      // The ask over the household's limit: held for an admin, no arr id.
      { id: "r-pending", mediaType: "movie", tmdbId: 587807, arrId: null, status: "pending", estimatedBytes: Math.round(12.3 * 1024 ** 3), qualityProfileId: 7, createdAt: new Date(Date.now() - 4 * hours) },
      { id: "r-ready", mediaType: "movie", tmdbId: 527774, arrId: 7003, status: "requested", createdAt: new Date(Date.now() - 26 * hours) },
      { id: "r-failed", mediaType: "movie", tmdbId: 791373, arrId: null, status: "failed", lastError: "unreachable", checkedAt: new Date(), createdAt: new Date(Date.now() - 96 * hours) },
    ],
  });
    check(
    "a row per request state, a waiting ask, and a series, was seeded",
    seededRequests.rows === 6,
    `${seededRequests.rows} rows`,
  );

  radarrStub.configure({
    movies: {
      568124: { arrId: 7001, inLibrary: true, hasFile: false, queued: false, title: "Encanto" },
      438631: { arrId: 7002, inLibrary: true, hasFile: false, queued: true, title: "Dune" },
      527774: { arrId: 7003, inLibrary: true, hasFile: true, queued: false, title: "Raya and the Last Dragon" },
      791373: { arrId: 7004, inLibrary: false, hasFile: false, queued: false, title: "Zack Snyder's Justice League" },
    },
  });
  sonarrStub.configure({
    series: {
      84773: {
        arrId: 3001,
        tvdbId: 404117,
        inLibrary: true,
        totalEpisodes: 16,
        episodeFiles: 16,
        queued: false,
        title: "The Rings of Power",
      },
    },
  });

  const states = [
    { key: "requested", mediaType: "movie", tmdbId: 568124, expect: "On its way" },
        { key: "downloading", mediaType: "movie", tmdbId: 438631, expect: "Downloading" },
    { key: "pending", mediaType: "movie", tmdbId: 587807, expect: "Waiting for approval" },
    { key: "ready", mediaType: "movie", tmdbId: 527774, expect: "Ready to watch" },
    { key: "try-again", mediaType: "movie", tmdbId: 791373, expect: "Try again" },
    { key: "series-ready", mediaType: "tv", tmdbId: 84773, expect: "Ready to watch" },
  ];

  const stateShots = [];
  for (const state of states) {
    const path = `/browse/${state.mediaType}/${state.tmdbId}`;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
    const arrived = await waitForChip(page, state.expect);
    const chip = await chipState(page);
    check(
      `the ${state.key} chip says “${state.expect}”`,
      arrived && chip !== null && chip.label === state.expect,
      `${chip?.label} on ${chip?.tag}`,
    );
    if (state.key === "try-again") {
      check(
        "a failed request explains itself in one sentence",
        chip !== null &&
          chip.text.includes("Couldn’t reach Radarr") &&
          chip.sentences.filter((sentence) => sentence.includes("Radarr")).length === 1,
        chip?.text.replace(/\n/g, " / "),
      );
    }
        if (state.key === "pending") {
      check(
        "a waiting chip says an admin has to say yes, and is not a control",
        chip !== null &&
          chip.tag === "p" &&
          chip.role === "status" &&
          chip.text.includes("An admin has to say yes."),
        `${chip?.tag}:${chip?.label} — ${chip?.text.replace(/\n/g, " / ")}`,
      );
    }
    if (state.key === "downloading") {
      check(
        "a downloading row asked the queue, not just the movie",
        radarrStub.calls.some((call) => call.startsWith(`GET /api/v3/queue`)),
        radarrStub.calls.filter((call) => call.includes("/queue")).join(" / ") || "no queue call",
      );
    }
    if (state.key === "series-ready") {
      check(
        "a series reads ready only when its episodes are all there",
        chip?.label === "Ready to watch",
        chip?.label,
      );
    }
    stateShots.push(...(await captureMatrix(page, `title-${state.key}`, `on the ${state.key} chip`, path)));
  }

  // ---- The overview full of real rows -------------------------------------
  // Read after every state has settled, and before the failed row is repaired
  // below, so the attention block has something to show. The chart's only
  // source is `request.created_at`, which is why it has a caption saying so.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const populatedOverview = await page.evaluate(() => {
    const stat = (key) => document.querySelector(`[data-stat="${key}"]`)?.getAttribute("data-value");
    const chart = document.querySelector("[data-chart]");
    const rule = document.querySelector("[data-status-rule]");
    return {
            stats: { week: stat("week"), pending: stat("pending"), ready: stat("ready"), failed: stat("failed") },
      weeks: chart?.getAttribute("data-weeks") ?? null,
      total: chart?.getAttribute("data-total") ?? null,
      bars: document.querySelectorAll("[data-week]").length,
      caption: (document.querySelector("[data-chart-caption]")?.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      ruleTotal: rule?.getAttribute("data-total") ?? null,
      legend: (rule?.textContent ?? "").replace(/\s+/g, " ").trim(),
      attention: document.querySelectorAll("[data-attention-request]").length,
      recent: document.querySelectorAll("[data-recent-requests] > li").length,
      connected: document.body.innerText.includes("Connected"),
    };
  });
    check(
    "the overview counts the week, the waiting ask, ready and failed rows it can prove",
    populatedOverview.stats.week === "6" &&
      populatedOverview.stats.pending === "1" &&
      populatedOverview.stats.ready === "2" &&
      populatedOverview.stats.failed === "1" &&
      populatedOverview.attention === 1 &&
      populatedOverview.recent === 5,
    `week ${populatedOverview.stats.week}, pending ${populatedOverview.stats.pending}, ready ${populatedOverview.stats.ready}, failed ${populatedOverview.stats.failed}, attention ${populatedOverview.attention}, recent ${populatedOverview.recent}`,
  );
    check(
    "the chart draws eight weeks and names its six rows",
    populatedOverview.weeks === "8" &&
      populatedOverview.total === "6" &&
      populatedOverview.bars === 8 &&
      populatedOverview.caption.includes("6 requests over 8 weeks") &&
      populatedOverview.caption.includes("5 films") &&
      populatedOverview.caption.includes("1 series"),
    `${populatedOverview.weeks} weeks, ${populatedOverview.total} total: ${populatedOverview.caption}`,
  );
    check(
    "the status rule is the legend for the same counts, the waiting one included",
    populatedOverview.ruleTotal === "6" &&
      populatedOverview.legend.includes("On its way") &&
      populatedOverview.legend.includes("Downloading") &&
      populatedOverview.legend.includes("Waiting on you") &&
      populatedOverview.legend.includes("Ready") &&
      populatedOverview.legend.includes("Failed"),
    populatedOverview.legend,
  );
  check(
    "the populated overview still makes no live-status claim",
    populatedOverview.connected === false,
    populatedOverview.connected ? "found the word" : "absent",
  );

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.screenshot({
    path: join(EVIDENCE_DIR, "settings-overview-populated-375-dark.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(150);
  await page.screenshot({
    path: join(EVIDENCE_DIR, "settings-overview-populated-900-light.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  // `/requests`: one list, four states and a series, read from SQLite alone.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/requests`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
    const list = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("main [data-request-list] > li")].map((row) => ({
      title: row.querySelector("a")?.textContent?.trim() ?? "",
      meta: row.querySelector("p")?.textContent?.trim() ?? "",
      word: row.querySelector("[data-request-control] button, [data-request-control] [role='status']")?.innerText?.trim() ?? "",
      buttons: [...row.querySelectorAll("[data-request-control] button")].map((button) => button.textContent?.trim() ?? ""),
      poster: Boolean(row.querySelector("img")),
      posterWidth: row.querySelector("img")?.getBoundingClientRect().width ?? 0,
      top: row.getBoundingClientRect().top,
    }));
    const block = document.querySelector("[data-approval-queue]");
    const queueRow = block?.querySelector("ul[role='list'] > li") ?? null;
    const listBox = document.querySelector("main [data-request-list]");
    const text = document.body.innerText;
    return {
      rows,
      pair: text.includes("Saving to") ? text.split("Saving to")[1]?.split("\n")[0]?.trim() ?? "" : "",
      sentence: text.split("Couldn’t reach Radarr").length - 1,
      columns: getComputedStyle(listBox).gridTemplateColumns,
      display: getComputedStyle(listBox).display,
      queue: block
        ? {
            heading: block.querySelector("h2")?.textContent?.trim() ?? "",
            rows: block.querySelectorAll("ul[role='list'] > li").length,
            title: queueRow?.querySelector("a")?.textContent?.trim() ?? "",
            href: queueRow?.querySelector("a")?.getAttribute("href") ?? "",
            meta: queueRow?.querySelectorAll("p")[0]?.textContent?.trim() ?? "",
            estimate: queueRow?.querySelector("[data-estimate]")?.textContent?.trim() ?? "",
            buttons: [...(queueRow?.querySelectorAll("[data-approval-actions] button") ?? [])].map((button) => button.textContent?.trim() ?? ""),
            aboveList: Boolean(block.compareDocumentPosition(listBox) & Node.DOCUMENT_POSITION_FOLLOWING),
          }
        : null,
    };
  });
    check(
    "the list shows every request with its word, newest first",
    list.rows.length === 6 &&
      list.rows[0]?.title === "The Lord of the Rings: The Rings of Power" &&
      list.rows.map((row) => row.word).join("|") ===
        "Ready to watch|On its way|Downloading|Waiting for approval|Ready to watch|Try again",
    list.rows.map((row) => `${row.title}:${row.word}`).join(" / "),
  );
  check(
    "each row leads with its title, only the failed one offers a retry, active and pending rows offer Cancel",
    list.rows.every((row) => row.title.length > 0) &&
      list.rows.filter((row) => row.buttons.includes("Try again")).length === 1 &&
      list.rows.filter((row) => row.buttons.includes("Cancel request")).length === 3,
    list.rows.map((row) => `${row.title}:${row.buttons.join("+") || "—"}`).join(" / "),
  );
  check(
    "the admin's queue names the waiting ask with its size and today's free space",
    list.queue !== null &&
      list.queue.heading === "Waiting for you" &&
      list.queue.rows === 1 &&
      list.queue.title === "Tom & Jerry" &&
      list.queue.href === "/browse/movie/587807" &&
      list.queue.meta === "Film · 2021 · asked by Alexandra · 4 hours ago" &&
      list.queue.estimate === "≈ 12.3 GB · 500 GB free on /storage/Movies",
    list.queue
      ? `${list.queue.heading}: ${list.queue.title} — ${list.queue.meta} — ${list.queue.estimate}`
      : "no queue block",
  );
  check(
    "the queue sits above the cuts and offers Approve and Decline",
    list.queue !== null &&
      list.queue.aboveList === true &&
      list.queue.buttons.join("|") === "Approve|Decline",
    list.queue ? `${list.queue.buttons.join(" / ")}, above the list ${list.queue.aboveList}` : "no queue block",
  );
  check(
    "the pair is visible once, and the failure is told in one shared sentence",
    list.pair.includes("Radarr /storage/Movies") &&
      list.pair.includes("Sonarr /storage/TvShows") &&
      list.sentence === 1,
    `pair “${list.pair}”, ${list.sentence} failure sentence(s)`,
  );
  check(
    "the list is one column of rows, not a poster wall",
    list.display === "block" &&
      list.columns === "none" &&
      list.rows.every((row, index) => row.posterWidth <= 64 && (index === 0 || row.top > list.rows[index - 1].top)),
    `display ${list.display}, columns ${list.columns}, widest poster ${Math.max(...list.rows.map((row) => row.posterWidth))}px`,
  );

    await shotBlock(page, "[data-approval-queue]", "requests-queue-375-dark.png");

  const requestShots = await captureMatrix(page, "requests", "on the request list", "/requests");

  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.waitForTimeout(150);
  await shotBlock(page, "[data-approval-queue]", "requests-queue-900-light.png");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  // The list's tab order, recorded before the failed row is repaired: the retry
  // button is one of the stops this pass is supposed to prove a ring on.
  const requestsStops = await keyboardPass(page, "/requests");

  // The retry, from the list, through the same route the chip uses.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/requests`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
    await page.click("main [data-request-list] > li:last-child [data-request-control] button");
  const retried = await page
    .waitForFunction(
      () =>
        document.querySelector("main [data-request-list] > li:last-child [data-request-control] [role='status']")
          ?.innerText?.trim() === "On its way",
      { timeout: 20_000 },
    )
    .then(() => true)
    .catch(() => false);
  const retryText = await page.evaluate(
    () => document.querySelector("main [data-request-list] > li:last-child")?.innerText?.trim() ?? "",
  );
  check(
    "a failed row repairs in place from the list",
    retried && retryText.includes("On its way") && !retryText.includes("Couldn’t reach Radarr"),
    retryText.replace(/\n/g, " / "),
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(EVIDENCE_DIR, "requests-retry-375-dark.png"), fullPage: true });

  // The account menu: the identity opens it, it holds exactly two items, Escape
  // closes it and gives the focus back, and the header does not overflow at
  // either width with it open.
  async function openMenu(theme, width) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.focus("header summary");
    await page.keyboard.press("Enter");
    return page.evaluate(() => {
      const details = document.querySelector("header details");
      const menu = details?.querySelector("div");
      const box = menu?.getBoundingClientRect();
      const name = document.querySelector("header span[title]");
      return {
        open: details?.open === true,
        items: [...(menu?.querySelectorAll("a, button") ?? [])].map((node) => node.textContent?.trim() ?? ""),
        right: box ? Math.round(box.right - window.innerWidth) : null,
        left: box ? Math.round(box.left) : null,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        nameWidth: name ? Math.round(name.getBoundingClientRect().width) : 0,
        nameText: name?.textContent?.trim() ?? "",
        nameClipped: name ? name.scrollWidth > name.clientWidth + 1 : true,
      };
    });
  }

  const menu375 = await openMenu("dark", 375);
  check(
    "the account menu opens from the keyboard and holds Browse, Requests and Sign out",
    menu375.open && menu375.items.join("|") === "Browse|Requests|Sign out",
    menu375.items.join(" | "),
  );
  check(
    "the open menu fits the phone and the account name keeps its width",
    menu375.overflow <= 1 &&
      menu375.right !== null &&
      menu375.right <= 0 &&
      menu375.nameWidth > 0 &&
      menu375.nameClipped === false,
    `“${menu375.nameText}” at ${menu375.nameWidth}px, ${menu375.right}px past the right edge, overflow ${menu375.overflow}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "account-menu-375-dark.png") });

  await page.focus("header summary");
  await page.keyboard.press("Escape");
  const escaped = await page.evaluate(() => ({
    open: document.querySelector("header details")?.open === true,
    focused: document.activeElement?.tagName.toLowerCase() === "summary",
  }));
  check(
    "Escape closes the menu and returns focus to the identity",
    escaped.open === false && escaped.focused === true,
    `open ${escaped.open}, focus on summary ${escaped.focused}`,
  );

  const menu900 = await openMenu("light", 900);
  check(
    "the menu fits at 900 in the light theme too",
    menu900.open && menu900.items.length === 3 && menu900.overflow <= 1 && (menu900.right ?? 99) <= 0,
    `${menu900.items.length} items, overflow ${menu900.overflow}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "account-menu-900-light.png") });
  await page.keyboard.press("Escape");

  // Lane 1 search. The verify database has no TMDB key — that is the state the
  // first assertion photographs — so search is exercised by saving a correctly
  // shaped key here, which is also the only way to prove the search path reads
  // through the same encrypted setting the rest of the app uses. Saving a key
  // clears every row snapshot (the app cannot know which key fetched them), so
  // the rows are re-seeded straight after.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/settings/integrations`, { waitUntil: "networkidle" });
  await page.fill("#tmdb-secret", "0123456789abcdef0123456789abcdef");
  await page.click('form:has(#tmdb-secret) button[type="submit"]');
  await page.waitForSelector('form:has(#tmdb-secret) p[role="status"]', { timeout: 20_000 });
  // A save that silently failed used to surface forty lines later as "0 posters",
  // which reads like TMDB returned nothing rather than the write not landing.
  const savedKey = await page
    .waitForFunction(() => document.body.innerText.includes("••••cdef"), { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check("the key saved and came back masked to its last four", savedKey);
  seedRows({ dbPath: DB_PATH });

  // ---------------------------------------------------------------------
  // Lane 3, slice 3 — TV seasons and episodes.
  //
  // Three claims carry this slice: the season list costs no call, a season
  // costs exactly one, and a failure never deletes what is cached. The stub's
  // request log is what makes the first two assertions instead of hopes.
  // A credential exists by now, which is what lets an uncached season be
  // fetched at all.
  // ---------------------------------------------------------------------
  await page.setViewportSize({ width: 375, height: 812 });
  const seasonCallsBefore = seasonRequests().length;
  const detailCallsBefore = detailRequests().length;
  await page.goto(`${BASE_URL}/browse/tv/85077`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);

  const seasonBlock = await seasonSectionState(page);
  const seriesRails = await titleRailState(page);
  check(
    "a series follows its creator for the third rail",
    seriesRails.labels.join(" | ") ===
      "More like this | More with Jonathan Roumie | More from Dallas Jenkins",
    seriesRails.labels.join(" | "),
  );
  check(
    "a series page lists its seasons after the cast rail",
    seasonBlock.section === true &&
      seasonBlock.heading === "Seasons" &&
      seasonBlock.castBeforeSeasons === true &&
      seasonBlock.seasonsBeforeTrailer === true,
    JSON.stringify({
      heading: seasonBlock.heading,
      castBefore: seasonBlock.castBeforeSeasons,
      beforeTrailer: seasonBlock.seasonsBeforeTrailer,
    }),
  );
  const seasonRows = seasonBlock.rows ?? [];
  check(
    "every season card names its season, links to its page and five carry their own poster",
    seasonRows.length === 6 &&
      seasonRows.every((row) => row.href === `/browse/tv/85077/season/${row.number}`) &&
      seasonRows.filter((row) => (row.poster ?? "").startsWith("/api/img/t/p/")).length === 5 &&
      seasonRows[seasonRows.length - 1]?.number === "0" &&
      seasonRows[seasonRows.length - 1]?.poster === null &&
      seasonRows[seasonRows.length - 1]?.fallback === "S0" &&
      seasonRows[0]?.label === "Season 1" &&
      seasonRows[0]?.meta === "8 episodes · 2019",
    seasonRows.map((row) => `${row.label}: ${row.meta} ${row.poster ? "art" : `type:${row.fallback}`}`).join(" / "),
  );
  check(
    "specials sort last and keep their own name",
    seasonRows[seasonRows.length - 1]?.number === "0" &&
      seasonRows[seasonRows.length - 1]?.label === "Specials",
    seasonRows.map((row) => row.label).join(" / "),
  );
  check(
    "a show with no episode index makes no season-card claim",
    seasonRows.every((row) => row.availability === null),
    seasonRows.map((row) => row.availability ?? "(none)").join(" / "),
  );
  check(
    "the season rows say a request covers the whole series",
    seasonBlock.scope === "Asking for a series requests every season.",
    seasonBlock.scope ?? "missing",
  );
  check(
    "a warm series page makes no TMDB call at all",
    seasonRequests().length === seasonCallsBefore && detailRequests().length === detailCallsBefore,
    `${seasonRequests().length - seasonCallsBefore} season, ${detailRequests().length - detailCallsBefore} detail`,
  );
  await shotBlock(page, "[data-season-section]", "title-seasons-375-dark.png");
  // The app has never photographed a hover state; this block adds one, so the
  // affordance is evidence rather than a CSS claim.
  await page.hover('[data-season-row="1"]');
  await shotBlock(page, "[data-season-section]", "title-seasons-hover-375-dark.png");

  const tvTitleShots = await captureMatrix(page, "title-tv", "on a series page", "/browse/tv/85077");
  // The matrix leaves the browser on the last cell: 900 in the light theme.
  check(
    "the seasons read as a two-column grid at 375",
    seasonBlock.display === "grid" && (seasonBlock.gridColumns ?? "").split(" ").length === 2,
    `${seasonBlock.display} ${seasonBlock.gridColumns}`,
  );
  const wideSeasons = await seasonSectionState(page);
  check(
    "at 900 the season grid grows to at least four columns",
    wideSeasons.display === "grid" && (wideSeasons.gridColumns ?? "").split(" ").length >= 4,
    `${wideSeasons.display} ${wideSeasons.gridColumns}`,
  );
  await shotBlock(page, "[data-season-section]", "title-seasons-900-light.png");
  await page.hover('[data-season-row="2"]');
  await shotBlock(page, "[data-season-section]", "title-seasons-hover-900-light.png");

  // One season is a row, not a heading over a row.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/tv/259909`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  const singleSeason = await seasonSectionState(page);
  check(
    "a one-season series drops the heading and labels its row Episodes",
    singleSeason.section === true &&
      singleSeason.heading === null &&
      singleSeason.rows?.length === 1 &&
      singleSeason.rows[0]?.label === "Episodes" &&
      singleSeason.rows[0]?.meta === "10 episodes · 2025",
    JSON.stringify({ heading: singleSeason.heading, rows: singleSeason.rows }),
  );
  await shotBlock(page, "[data-season-section]", "title-season-single-375-dark.png");

  // A film has no season list at all, whatever the payload says.
  await page.goto(`${BASE_URL}/browse/movie/438631`, { waitUntil: "networkidle" });
  check(
    "a film has no seasons block",
    (await page.locator("[data-season-section]").count()) === 0,
    "no section",
  );

  // An uncached season: exactly one call, and a reload is served from the row.
  const seasonTwoCalls = () =>
    seasonRequests().filter((path) => path === "/3/tv/85077/season/2").length;
  const seasonTwoBefore = seasonTwoCalls();
  await page.goto(`${BASE_URL}/browse/tv/85077/season/2`, { waitUntil: "networkidle" });
  const seasonTwoAfter = seasonTwoCalls();
  check(
    "the first visit to a season fetches it exactly once",
    seasonTwoAfter === seasonTwoBefore + 1,
    `${seasonTwoBefore} → ${seasonTwoAfter}`,
  );
  await page.reload({ waitUntil: "networkidle" });
  check(
    "a second visit serves the cached season without a call",
    seasonTwoCalls() === seasonTwoAfter,
    `${seasonTwoAfter} → ${seasonTwoCalls()}`,
  );

  // The populated season, read from what the browser drew.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/tv/85077/season/1`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  const seasonOne = await seasonPageState(page);
  check(
    "a season page names the season, its count and its series",
    seasonOne.heading === "Season 1" &&
      seasonOne.meta === "8 episodes · 2019" &&
      seasonOne.backHref === "/browse/tv/85077" &&
      (seasonOne.backText ?? "").includes("The Chosen"),
    JSON.stringify({ heading: seasonOne.heading, meta: seasonOne.meta, back: seasonOne.backText }),
  );
  check(
    "the season page lists every episode in order with its date and runtime",
    seasonOne.rows.length === 8 &&
      seasonOne.rows[0]?.number === "1" &&
      seasonOne.rows[0]?.name === "I Have Called You by Name" &&
      seasonOne.rows[0]?.meta === "21 Apr 2019 · 54m" &&
      seasonOne.rows[7]?.number === "8" &&
      seasonOne.rows[7]?.name === "I Am He",
    `${seasonOne.rows.length} rows, first “${seasonOne.rows[0]?.name}” ${seasonOne.rows[0]?.meta}`,
  );
  check(
    "the season page carries the season synopsis and its own season-scoped ask",
    (seasonOne.overview ?? "").startsWith("A carpenter in Roman-occupied Galilee") &&
      seasonOne.chip === 1,
    `overview ${seasonOne.overview ? "present" : "missing"}, chip ${seasonOne.chip}`,
  );
  check(
    "a show with no episode index shows no status line and no episode pill",
    seasonOne.availability === null && seasonOne.rows.every((row) => row.status === null),
    `header ${seasonOne.availability ?? "(none)"}, pills ${seasonOne.rows.filter((row) => row.status).length}`,
  );
  check(
    "the season page has its own cover over the series backdrop",
    seasonOne.hero &&
      (seasonOne.poster ?? "").startsWith("/api/img/t/p/") &&
      (seasonOne.backdrop ?? "").startsWith("/api/img/t/p/"),
    `hero ${seasonOne.hero}, poster ${seasonOne.poster ? "yes" : "no"}, backdrop ${seasonOne.backdrop ? "yes" : "no"}`,
  );
  check(
    "every episode row has a still, a synopsis and a link to its page",
    seasonOne.rows.length === 8 &&
      seasonOne.stills === 8 &&
      seasonOne.rows.every(
        (row) =>
          (row.still ?? "").startsWith("/api/img/t/p/") &&
          (row.synopsis ?? "").length > 20 &&
          row.href === `/browse/tv/85077/season/1/episode/${row.number}`,
      ),
    `${seasonOne.stills} stills, first ${seasonOne.rows[0]?.synopsis ? "has a synopsis" : "has none"}`,
  );

  const seasonShots = await captureMatrix(page, "season", "on a season page", "/browse/tv/85077/season/1");

  // ---- Lane 8 — episode availability -------------------------------------
  // Plex indexes One Piece but owns three of the six episodes TMDB lists. The
  // season card and the season page must describe that one snapshot in their
  // own vocabulary: a count on the title page, a status on every row.
  const plexCallsBeforeEpisodes = plexStub.calls.length;

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/tv/37854`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  const ownedShow = await seasonSectionState(page);
  check(
    "a partly owned show's season card counts what is on Plex",
    ownedShow.rows?.length === 1 && ownedShow.rows[0]?.availability === "3 of 6 on Plex",
    ownedShow.rows?.map((row) => row.availability ?? "(none)").join(" / ") ?? "no rows",
  );
  await shotBlock(page, "[data-season-section]", "title-season-availability-375-dark.png");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await shotBlock(page, "[data-season-section]", "title-season-availability-375-light.png");
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await shotBlock(page, "[data-season-section]", "title-season-availability-900-dark.png");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await shotBlock(page, "[data-season-section]", "title-season-availability-900-light.png");

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/tv/37854/season/1`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  const ownedSeason = await seasonPageState(page);
  check(
    "the season header splits owned, missing and upcoming",
    ownedSeason.availability === "3 of 6 on Plex · 1 missing · 2 upcoming",
    ownedSeason.availability ?? "(none)",
  );
  check(
    "every episode row carries its own status",
    ownedSeason.rows.length === 6 &&
      ownedSeason.rows.slice(0, 3).every((row) => row.status === "on-plex") &&
      ownedSeason.rows[3]?.status === "missing" &&
      ownedSeason.rows[4]?.status === "upcoming" &&
      ownedSeason.rows[5]?.status === "upcoming" &&
      ownedSeason.rows[0]?.statusText === "On Plex" &&
      ownedSeason.rows[3]?.statusText === "Missing" &&
      ownedSeason.rows[4]?.statusText === "Upcoming 5 Dec 2030",
    ownedSeason.rows.map((row) => `${row.number}:${row.status ?? "(none)"}`).join(" / "),
  );
  check(
    "episode statuses render from SQLite without opening a Plex socket",
    plexStub.calls.length === plexCallsBeforeEpisodes,
    `${plexStub.calls.length - plexCallsBeforeEpisodes} call(s) during render`,
  );
  const seasonAvailabilityShots = await captureMatrix(
    page,
    "season-availability",
    "on an availability season page",
    "/browse/tv/37854/season/1",
  );

  // ---- The episode page ---------------------------------------------------
  // Rendered from the same season payload: a warm season must cost no call.
  await page.setViewportSize({ width: 375, height: 812 });
  const episodeCallsBefore = seasonRequests().length;
  await page.goto(`${BASE_URL}/browse/tv/85077/season/1/episode/1`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await settleImages(page);
  const firstEpisode = await episodePageState(page);
  check(
    "the episode page opens from the season cache without another season call",
    seasonRequests().length === episodeCallsBefore,
    `${seasonRequests().length - episodeCallsBefore} call(s)`,
  );
  check(
    "an episode page shows the banner, the episode identity and its synopsis",
    (firstEpisode.banner ?? "").startsWith("/api/img/t/p/") &&
      firstEpisode.heading === "I Have Called You by Name" &&
      (firstEpisode.meta ?? "").startsWith("S1E1") &&
      (firstEpisode.overview ?? "").startsWith("Two brothers struggle"),
    `${firstEpisode.meta} · banner ${firstEpisode.banner ? "yes" : "no"}`,
  );
  check(
    "the episode page links back to its season and on to the next episode",
    firstEpisode.back === "/browse/tv/85077/season/1" &&
      firstEpisode.prev === null &&
      firstEpisode.next === "/browse/tv/85077/season/1/episode/2",
    `back ${firstEpisode.back}, prev ${firstEpisode.prev}, next ${firstEpisode.next}`,
  );
  // Four states for the new route: both widths, both themes, each with the
  // no-overflow assertion `captureMatrix` applies to every other screen.
  const episodeShots = await captureMatrix(page, "episode", "on an episode page", "/browse/tv/85077/season/1/episode/1");
  check(
    "the episode matrix cost no season call",
    seasonRequests().length === episodeCallsBefore,
    `${seasonRequests().length - episodeCallsBefore} call(s)`,
  );

  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  await page.goto(`${BASE_URL}/browse/tv/85077/season/1/episode/2`, { waitUntil: "networkidle" });
  const secondEpisode = await episodePageState(page);
  check(
    "the second episode links back to the first",
    secondEpisode.prev === "/browse/tv/85077/season/1/episode/1",
    secondEpisode.prev ?? "no prev",
  );

  // Aired, with a still and no synopsis: the honest sentence, not a blank.
  await page.goto(`${BASE_URL}/browse/tv/85077/season/5/episode/6`, { waitUntil: "networkidle" });
  const noSynopsis = await episodePageState(page);
  check(
    "an episode TMDB has no synopsis for says so, and keeps its banner",
    noSynopsis.overview === "Synopsis not available." &&
      (noSynopsis.banner ?? "").startsWith("/api/img/t/p/"),
    `${noSynopsis.overview} · banner ${noSynopsis.banner ? "yes" : "no"}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "episode-no-synopsis-375-dark.png"), fullPage: true });

  // Unknown and malformed episode URLs are 404s before any fetch.
  const episodeCallsBeforeBad = seasonRequests().length;
  const badEpisode = await page.goto(`${BASE_URL}/browse/tv/85077/season/1/episode/99`, { waitUntil: "networkidle" });
  const badEpisodeShape = await page.goto(`${BASE_URL}/browse/tv/85077/season/1/episode/abc`, { waitUntil: "networkidle" });
  const movieEpisode = await page.goto(`${BASE_URL}/browse/movie/85077/season/1/episode/1`, { waitUntil: "networkidle" });
  // An unlisted season must 404 without minting the season fetch that metadata
  // would otherwise make before the body checks membership.
  const unlistedEpisodeSeason = await page.goto(`${BASE_URL}/browse/tv/85077/season/9/episode/1`, { waitUntil: "networkidle" });
  check(
    "an unknown or malformed episode URL is a 404",
    badEpisode?.status() === 404 &&
      badEpisodeShape?.status() === 404 &&
      movieEpisode?.status() === 404 &&
      unlistedEpisodeSeason?.status() === 404,
    `${badEpisode?.status()} / ${badEpisodeShape?.status()} / ${movieEpisode?.status()} / ${unlistedEpisodeSeason?.status()}`,
  );
  check(
    "a rejected episode URL never reaches TMDB",
    seasonRequests().length === episodeCallsBeforeBad,
    `${seasonRequests().length - episodeCallsBeforeBad} calls`,
  );

  // An empty season says so; it does not render an empty list.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/tv/85077/season/0`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const emptySeason = await seasonPageState(page);
  check(
    "an empty season says so instead of rendering an empty list",
    emptySeason.rows.length === 0 &&
      emptySeason.empty === "TMDB lists no episodes for this season yet." &&
      emptySeason.heading === "Specials" &&
      emptySeason.poster === null &&
      emptySeason.heroFallback === "S0",
    JSON.stringify({
      rows: emptySeason.rows.length,
      empty: emptySeason.empty,
      heading: emptySeason.heading,
      poster: emptySeason.poster,
      fallback: emptySeason.heroFallback,
    }),
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "season-empty-375-dark.png"), fullPage: true });

  // Unaired episodes keep their date and lose their emphasis.
  await page.goto(`${BASE_URL}/browse/tv/85077/season/5`, { waitUntil: "networkidle" });
  const airing = await seasonPageState(page);
  const aired = airing.rows.find((row) => !row.unaired);
  const future = airing.rows.filter((row) => row.unaired);
  check(
    "unaired episodes keep their date and are muted",
    airing.rows.length === 8 &&
      future.length === 2 &&
      aired !== undefined &&
      future.every((row) => row.color !== aired.color && row.meta.length > 0),
    `${future.length} unaired of ${airing.rows.length}; “${future[0]?.meta}”`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "season-unaired-375-dark.png"), fullPage: true });

  // Nothing cached and TMDB down: a retry, not a blank page.
  failedSeasons.add("85077:3");
  const coldFail = await page.goto(`${BASE_URL}/browse/tv/85077/season/3`, { waitUntil: "networkidle" });
  const coldState = await seasonPageState(page);
  check(
    "a season that fails with nothing cached offers a retry",
    coldFail?.status() === 200 && coldState.error !== null && coldState.tryAgain,
    `status ${coldFail?.status()}, error ${coldState.error ? "shown" : "missing"}, retry ${coldState.tryAgain}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "season-error-375-dark.png"), fullPage: true });

  // The episode route's error state offers the same way out as its sibling.
  await page.goto(`${BASE_URL}/browse/tv/85077/season/3/episode/1`, { waitUntil: "networkidle" });
  const episodeError = await page.evaluate(() => ({
    error: document.querySelector("[data-episode-error]") !== null,
    retry: [...document.querySelectorAll("a, button")].some((node) => node.textContent?.trim() === "Try again"),
  }));
  check(
    "an episode that fails with nothing cached offers a retry",
    episodeError.error && episodeError.retry,
    `error ${episodeError.error}, retry ${episodeError.retry}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "episode-error-375-dark.png"), fullPage: true });

  // Something cached and TMDB down: the list survives, and says it is old.
  // The seeded row is fresh, so it has to be aged past the 6-hour TTL first —
  // otherwise `getSeason` serves it without asking and there is no failure to
  // survive.
  const seasonOneFixture = SEASON_FIXTURES.find(
    (row) => row.tmdbId === 85077 && row.season.seasonNumber === 1,
  );
  seedSeasons({
    dbPath: DB_PATH,
    rows: [seasonOneFixture],
    fetchedAt: new Date(Date.now() - 7 * 60 * 60 * 1000),
  });
  failedSeasons.add("85077:1");
  await page.goto(`${BASE_URL}/browse/tv/85077/season/1`, { waitUntil: "networkidle" });
  const staleSeason = await seasonPageState(page);
  check(
    "a failed refresh keeps the cached episodes and says they are old",
    staleSeason.stale && staleSeason.rows.length === 8,
    `stale ${staleSeason.stale}, ${staleSeason.rows.length} rows`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "season-stale-375-dark.png"), fullPage: true });
  failedSeasons.delete("85077:1");
  failedSeasons.delete("85077:3");

  // A season URL is refused before it can become a fetch or a cache row.
  const seasonCallsBeforeBad = seasonRequests().length;
  const filmSeason = await page.goto(`${BASE_URL}/browse/movie/85077/season/1`, { waitUntil: "networkidle" });
  const unlistedSeason = await page.goto(`${BASE_URL}/browse/tv/85077/season/9`, { waitUntil: "networkidle" });
  const badSeason = await page.goto(`${BASE_URL}/browse/tv/85077/season/abc`, { waitUntil: "networkidle" });
  check(
    "a film, an unlisted season and a non-numeric season are all 404s",
    filmSeason?.status() === 404 && unlistedSeason?.status() === 404 && badSeason?.status() === 404,
    `${filmSeason?.status()} / ${unlistedSeason?.status()} / ${badSeason?.status()}`,
  );
  check(
    "a rejected season URL never reaches TMDB",
    seasonRequests().length === seasonCallsBeforeBad,
    `${seasonRequests().length - seasonCallsBeforeBad} calls`,
  );

  // The cast rail shrank in this slice; the arrows and the overflow still hold.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${BASE_URL}/browse/movie/634649`, { waitUntil: "networkidle" });
  await settleImages(page);
  const shrunkCast = await castState(page);
  check(
    "the shrunk cast rail still overflows at 900 with six 4:5 boxes",
    shrunkCast.cards === 6 &&
      shrunkCast.rail !== null &&
      shrunkCast.rail.scrollWidth > shrunkCast.rail.clientWidth &&
      shrunkCast.aspects.every((aspect) => aspect !== null && Math.abs(aspect - 4 / 5) < 0.01),
    `${shrunkCast.rail?.scrollWidth} > ${shrunkCast.rail?.clientWidth}`,
  );

  // One rail that reached no endpoint while its siblings did: the state rails
  // add, and the one a heading alone would have hidden. A credential exists by
  // now, so the dropped row snapshot sends the read upstream — to the stub,
  // which does not answer list endpoints, so the rail fails the way a dead
  // endpoint fails rather than looking unconfigured.
  await page.setViewportSize({ width: 375, height: 812 });
  clearRow({ dbPath: DB_PATH, rowId: "series-on-air" });
  await page.goto(`${BASE_URL}/browse`, { waitUntil: "networkidle" });
  const partial = await page.evaluate(() =>
    [...document.querySelectorAll("main section")].map((section) => ({
      label: section.querySelector("h2")?.textContent?.trim() ?? "",
      cards: section.querySelectorAll("li").length,
      note: section.querySelector("p")?.textContent?.trim() ?? "",
    })),
  );
  check(
    "one failed rail keeps its heading and says why, beside the rails that worked",
    partial.length === (christmasActive ? 4 : 3) &&
      (partial[0]?.cards ?? 0) >= 12 &&
      partial[2]?.cards === 0 &&
      partial[2]?.note.includes("didn’t answer") &&
      partial.slice(3).every((section) => section.cards > 0),
    `${partial.map((section) => `${section.label}:${section.cards}`).join(" / ")} — “${partial[2]?.note}”`,
  );
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.screenshot({ path: join(EVIDENCE_DIR, "browse-partial-375-dark.png"), fullPage: true });
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${BASE_URL}/browse`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.screenshot({ path: join(EVIDENCE_DIR, "browse-partial-900-light.png"), fullPage: true });
  seedRows({ dbPath: DB_PATH });
  await page.setViewportSize({ width: 375, height: 812 });

  const searchResponse = await page.goto(`${BASE_URL}/browse?q=dune`, { waitUntil: "networkidle" });
  const search = await page.evaluate(() => {
    const form = document.querySelector('form[role="search"]');
    return {
      heading: document.querySelector("#results-heading")?.textContent?.trim() ?? "",
      headings: [...document.querySelectorAll("main h1")].map((h1) => h1.textContent?.trim() ?? ""),
      back: [...document.querySelectorAll("main a")].find((link) =>
        link.textContent?.includes("Browse the lists"),
      )?.getAttribute("href"),
      posters: document.querySelectorAll("main img[data-poster-image]").length,
      rails: document.querySelectorAll("main [data-rail]").length,
      chips: document.querySelectorAll('nav[aria-label="Filter by type"]').length,
      hrefs: [...document.querySelectorAll("main ul li a")].map((link) => link.getAttribute("href")),
      pager: [...document.querySelectorAll("main nav a")].map((link) => link.getAttribute("href")),
      pageLine: [...document.querySelectorAll("main p")]
        .map((p) => p.textContent?.trim())
        .find((text) => text?.startsWith("Page ")),
      formMethod: form?.getAttribute("method") ?? "",
      formAction: form?.getAttribute("action") ?? "",
      text: document.body.innerText,
    };
  });

  check(
    "search names the query and renders the stub's titles",
    searchResponse?.status() === 200 &&
      search.heading === "Results for “dune”" &&
      search.posters === 2,
    `${search.heading} — ${search.posters} posters`,
  );
  check(
    "search drops people and malformed results",
    !search.text.includes("A Person") && !search.text.includes("9002") && search.posters === 2,
    search.text.includes("A Person") ? "a person reached the wall" : "filtered",
  );
  check(
    "search results link to their title pages",
    search.hrefs.length === 2 && search.hrefs.every((href) => /^\/browse\/(movie|tv)\/\d+$/.test(href ?? "")),
    search.hrefs.join(", "),
  );
  check(
    "search pagination names the next page",
    search.pageLine === "Page 1 of 2" && search.pager.includes("/browse?q=dune&page=2"),
    `${search.pageLine}; ${search.pager.join(", ")}`,
  );
  check(
    "a search owns the page heading, the rails and the chips",
    search.headings.length === 1 &&
      search.headings[0] === "Results for “dune”" &&
      search.rails === 0 &&
      search.chips === 0,
    `${search.headings.join(" | ")} — ${search.rails} rails, ${search.chips} chip groups`,
  );
  check(
    "results offer a labelled way back to the rows",
    search.back === "/browse",
    search.back ?? "no link",
  );

  // Server rendering is the claim option A makes: the same URL answers with the
  // results in the HTML, so a deep link, a first paint and a back-button restore
  // cannot disagree.
  const serverRendered = await page.request.get(`${BASE_URL}/browse?q=dune`);
  const serverHtml = await serverRendered.text();
  check(
    "search results are in the server HTML, not a client fetch",
    serverRendered.ok() && serverHtml.includes("results-heading") && serverHtml.includes("Dune"),
    `status ${serverRendered.status()}, ${serverHtml.length} bytes`,
  );

  const searchShots = await captureMatrix(page, "search", "on search results", "/browse?q=dune");

  // Search is the third surface that draws the availability pill, and it builds
  // its own batch map rather than reusing the rails'. One owned result beside an
  // unowned one is the evidence, and neither may open a Plex socket: by now the
  // snapshot is minutes old, so the TTL matters here rather than on first load.
  const plexCallsBeforeSearch = plexStub.calls.length;
  await page.goto(`${BASE_URL}/browse?q=one%20piece`, { waitUntil: "networkidle" });
  const searchTags = await page.evaluate(() => {
    const tags = {};
    for (const link of document.querySelectorAll('main a[href^="/browse/"]')) {
      const pill = link.querySelector("[data-availability]");
      tags[link.getAttribute("href")] = pill ? pill.textContent.trim() : null;
    }
    return tags;
  });
  check(
    "a search result Plex owns carries the tag, and its neighbour does not",
    searchTags["/browse/tv/37854"] === "On Plex" && searchTags["/browse/movie/438631"] == null,
    `owned ${searchTags["/browse/tv/37854"] ?? "(none)"}, unowned ${
      searchTags["/browse/movie/438631"] ?? "(none)"
    }`,
  );
  check(
    "a search render opened no Plex socket",
    plexStub.calls.length === plexCallsBeforeSearch,
    `${plexStub.calls.length - plexCallsBeforeSearch} call(s) during render`,
  );

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse?q=zzzzz`, { waitUntil: "networkidle" });
  const none = await page.evaluate(() => ({
    line: document.body.innerText.includes("Nothing matches “zzzzz”"),
    posters: document.querySelectorAll("main img[data-poster-image]").length,
    clear: Boolean(
      [...document.querySelectorAll("main a")].find((link) => link.textContent?.includes("Clear the search")),
    ),
  }));
  check(
    "a search with no results names the query and offers a way back",
    none.line && none.posters === 0 && none.clear,
    `line ${none.line}, posters ${none.posters}, clear ${none.clear}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "search-none-375-dark.png"), fullPage: true });

  // The same state in the other theme: the panel is a border and two greys, and
  // which of them disappears at 375 light is not something to assume.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE_DIR, "search-none-375-light.png"), fullPage: true });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });

  // Page 2: the state where the pager has to say where you are, not just where
  // you can go.
  await page.goto(`${BASE_URL}/browse?q=dune&page=2`, { waitUntil: "networkidle" });
  const page2 = await page.evaluate(() => ({
    heading: document.querySelector("#results-heading")?.textContent?.trim() ?? "",
    line: document.querySelector("#results-page")?.textContent?.trim() ?? "",
    pager: [...document.querySelectorAll("main nav a")].map((link) => link.getAttribute("href")),
  }));
  check(
    "the second page names its position and offers the way back",
    page2.line === "Page 2 of 2" && page2.pager.includes("/browse?q=dune"),
    `${page2.heading} — ${page2.line}; ${page2.pager.join(", ")}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "search-page2-375-dark.png"), fullPage: true });

  // A search that fails: the panel that only ever existed in source until now.
  await page.goto(`${BASE_URL}/browse?q=boom`, { waitUntil: "networkidle" });
  const failedSearch = await page.evaluate(() => ({
    heading: document.querySelector("#results-heading")?.textContent?.trim() ?? "",
    says: document.body.innerText.includes("Search didn’t answer"),
    retry: [...document.querySelectorAll("main a, main button")].some((link) =>
      (link.textContent ?? "").includes("Try again"),
    ),
    posters: document.querySelectorAll("main img[data-poster-image]").length,
  }));
  check(
    "a failed search says so, keeps the query and offers a retry",
    failedSearch.says && failedSearch.retry && failedSearch.posters === 0,
    `${failedSearch.heading} — says ${failedSearch.says}, retry ${failedSearch.retry}`,
  );
  await page.screenshot({ path: join(EVIDENCE_DIR, "search-error-375-dark.png"), fullPage: true });

  // Identity has to survive at 375, where the header is tightest.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  const identity = await page.evaluate(() => {
    const node = document.querySelector("header span[title]");
    if (!node) return null;
    const box = node.getBoundingClientRect();
    // Sign out lives inside the menu now, so the right edge that must fit is the
    // menu's own: a closed menu is only as wide as the identity that opens it.
    const menu = document.querySelector("header details")?.getBoundingClientRect();
    return {
      width: Math.round(box.width),
      height: Math.round(box.height),
      // The flaw was an ellipsis, so the check is that the visible name fits.
      clipped: node.scrollWidth > node.clientWidth + 1,
      title: node.getAttribute("title"),
      pastRight: Math.round((menu?.right ?? 9999) - window.innerWidth),
      opensMenu: Boolean(document.querySelector("header details summary")),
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
        identity.title === ADMIN.name &&
        identity.opensMenu,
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
    // Three rails are ~55 stops once each region and every card is counted, so
    // the cap has to be high enough to reach the wrap; otherwise the pass
    // records the first forty stops and reports a clean page it never finished.
    { title: "The shelf (`/`)", stops: await keyboardPass(page, "/", 100) },
    { title: "The admin overview (`/settings`)", stops: await keyboardPass(page, "/settings") },
    {
      title: "Integrations (`/settings/integrations`)",
      stops: await keyboardPass(page, "/settings/integrations"),
    },
    {
      title: "Accounts page 2 (`/settings/accounts?page=2`)",
      stops: await keyboardPass(page, "/settings/accounts?page=2"),
    },
    {
      title: "Invitations (`/settings/invitations`)",
      stops: await keyboardPass(page, "/settings/invitations"),
    },
    {
      title: "The vault (`/settings/vault`)",
      stops: await keyboardPass(page, "/settings/vault"),
    },
    { title: "Browse rows (`/browse`)", stops: await keyboardPass(page, "/browse", 100) },
    { title: "Browse results (`/browse?q=dune`)", stops: await keyboardPass(page, "/browse?q=dune") },
    { title: "A title (`/browse/movie/634649`)", stops: await keyboardPass(page, "/browse/movie/634649") },
    {
      title: "A title that is ready (`/browse/movie/527774`)",
      stops: await keyboardPass(page, "/browse/movie/527774"),
    },
    {
      title: "A title asking for it (`/browse/movie/624860`)",
      stops: await keyboardPass(page, "/browse/movie/624860"),
    },
    { title: "A series (`/browse/tv/85077`)", stops: await keyboardPass(page, "/browse/tv/85077") },
    {
      title: "A season (`/browse/tv/85077/season/1`)",
      stops: await keyboardPass(page, "/browse/tv/85077/season/1"),
    },
    { title: "The request list (`/requests`)", stops: requestsStops },
    { title: "The request list, empty (`/requests`)", stops: emptyStops },
    { title: "The request defaults form (`/requests`)", stops: setupStops },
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

  // The title page's two new controls are stops, not just paint: the cast
  // rail's focusable region and each disclosure's summary. The ring itself is
  // already checked above; this proves the pass reached them at all.
  const titleStops = keyboard.find((section) => section.title.startsWith("A title (`"))?.stops ?? [];
  const castStop = titleStops.find((stop) => stop.dataRail === "cast");
  const trailerLabels = ["Official Trailer", "Official Teaser Trailer", "First 10 Minutes"];
  const trailerStops = titleStops.filter((stop) => stop.tag === "summary");
  check(
    "the title keyboard pass reaches the cast rail and every trailer summary",
    castStop !== undefined &&
      castStop.outlineStyle !== "none" &&
      parseFloat(castStop.outlineWidth) > 0 &&
      trailerLabels.every((label) => trailerStops.some((stop) => stop.label === label)),
    `cast ${castStop ? "reached" : "missing"} · summaries ${trailerStops.map((stop) => stop.label).join(" / ")}`,
  );

  // The seasons block is part of the tab order, not a block you can only read:
  // every row is a link with its own stop, and the series page's pass has to
  // reach all six of them (five seasons plus Specials).
  const seriesStops = keyboard.find((section) => section.title.startsWith("A series (`"))?.stops ?? [];
  const seasonRowStops = seriesStops.filter((stop) => stop.dataSeason !== null);
  check(
    "the series keyboard pass reaches all six season rows",
    seasonRowStops.length === 6 &&
      seasonRowStops.every((stop) => stop.outlineStyle !== "none" && parseFloat(stop.outlineWidth) > 0),
    `${seasonRowStops.length} rows: ${seasonRowStops.map((stop) => stop.dataSeason).join(" / ")}`,
  );

  // The season page's only way back is the link naming the series, so it has to
  // be a stop with a ring rather than a styled word.
  const seasonPageStops =
    keyboard.find((section) => section.title.startsWith("A season (`"))?.stops ?? [];
  const backStop = seasonPageStops.find((stop) => stop.dataSeasonBack === true);
  // "First" means first *in the page*, not first after the browser's own chrome:
  // the back link sits below the header, so header controls legitimately come
  // before it. Comparing the first `main` stop is the claim the spec makes.
  const firstMainStop = seasonPageStops.find((stop) => stop.inMain === true);
  check(
    "the season page's back link is the first content stop, with a ring",
    backStop !== undefined &&
      backStop === firstMainStop &&
      backStop.outlineStyle !== "none" &&
      parseFloat(backStop.outlineWidth) > 0,
    backStop ? `${backStop.tag}:${backStop.label}` : "missing",
  );

  // A pass that hits the cap stops early and reports a clean half-page. Three
  // rails are 43 card links plus 3 regions, 3 chips, the search pair and the
  // header, so anything under 49 stops on the two list pages is a truncated
  // pass, not a short page.
  const railPageStops = [
    keyboard.find((section) => section.title.startsWith("The shelf"))?.stops.length ?? 0,
    keyboard.find((section) => section.title.startsWith("Browse rows"))?.stops.length ?? 0,
  ];
  check(
    "the keyboard pass reaches every rail and chip on both list pages",
    railPageStops.every((count) => count >= 49),
    `shelf ${railPageStops[0]}, browse ${railPageStops[1]}`,
  );

  // The two integrations have identically labelled fields. Recording by identity
  // is only worth it if the record proves both groups were reached.
  const integrationStops =
    keyboard.find((section) => section.title.startsWith("Integrations (`"))?.stops ?? [];
  const contexts = [...new Set(integrationStops.map((s) => s.context))];
  check(
    "the integrations tab order reaches both integrations",
    contexts.includes("radarr") && contexts.includes("sonarr"),
    `${integrationStops.length} stops, ${contexts.join(" / ")}`,
  );
  const accountStops =
    keyboard.find((section) => section.title.startsWith("Accounts page 2"))?.stops ?? [];
  check(
    "the accounts tab order reaches the add form and a role control",
    accountStops.some((stop) => stop.label === "Add account") &&
      accountStops.some((stop) => stop.label === "Save role"),
    `${accountStops.length} stops`,
  );
  const overviewStops =
    keyboard.find((section) => section.title.startsWith("The admin overview"))?.stops ?? [];
  check(
    "the overview tab order reaches the update check",
    overviewStops.some((stop) => stop.label === "Check now"),
    overviewStops.map((stop) => stop.label).join(" / "),
  );
  const invitationStops =
    keyboard.find((section) => section.title.startsWith("Invitations"))?.stops ?? [];
  check(
    "the invitations tab order offers the accounts link",
    invitationStops.some((stop) => stop.label.includes("Add an account instead")),
    invitationStops.map((stop) => stop.label).join(" / "),
  );

  // The chip is a control in exactly two states, and a live region in none.
  const askStops = keyboard.find((section) => section.title.includes("asking"))?.stops ?? [];
  check(
    "the chip is exactly one keyboard stop in the ask state",
    askStops.filter((stop) => stop.tag === "button" && stop.label.includes("Ask for it")).length === 1,
    askStops.map((stop) => `${stop.tag}:${stop.label}`).join(" / "),
  );
  const inertStops = keyboard.find((section) => section.title.includes("that is ready"))?.stops ?? [];
  // The keyboard array ends on another screen, so the page is re-opened here to
  // prove the chip was actually inert — otherwise "no stop labelled Ready to
  // watch" is true of a page that never showed the word.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/browse/movie/527774`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const inertChip = await chipState(page);
  check(
    "an inert chip is not a keyboard stop",
    inertChip !== null &&
      inertChip.tag === "p" &&
      inertChip.label === "Ready to watch" &&
      !inertStops.some((stop) => /On its way|Ready to watch|Downloading/.test(stop.label)),
    `chip ${inertChip?.tag}:${inertChip?.label} · stops ${inertStops.map((stop) => stop.label).join(" / ")}`,
  );
  const listStops = keyboard.find((section) => section.title.includes("request list"))?.stops ?? [];
  check(
    "the list's retry is a keyboard stop",
    listStops.some((stop) => stop.tag === "button" && stop.label.includes("Try again")),
    listStops.map((stop) => `${stop.tag}:${stop.label}`).join(" / "),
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
      `Every stop on every recorded screen shows a ring: **${
        rings.every((ring) => ring.ringed === ring.total) ? "yes" : "no"
      }**.`,
      "",
    ].join("\n"),
  );

  // Sign out and back in, so the login form is exercised in a browser and not only
  // through the setup server action. Sign out lives inside the account menu.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.click("header summary");
  await page.click('header details button:has-text("Sign out")');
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
      ...wallShots.map((name) => `- \`${name}\` (home, Just added then three rails)`),
      ...browseShots.map((name) => `- \`${name}\` (browse, three rails plus the in-season preview when one is open)`),
      ...genreShots.map((name) => `- \`${name}\` (a genre page, all universal cuts for both kinds)`),
      ...genreUpcomingShots.map((name) => `- \`${name}\` (a genre page, coming soon)`),
      ...genreFilmsShots.map((name) => `- \`${name}\` (a genre page narrowed to films)`),
      ...seasonalShots.map((name) => `- \`${name}\` (a seasonal collection, both kinds)`),
      ...seasonalFilmsShots.map((name) => `- \`${name}\` (a seasonal collection narrowed to films)`),
      ...titleGenreShots.map((name) => `- \`${name}\` (a title's genre chips)`),
      "- `poster-genre-375-dark.png`, `poster-genre-375-light.png` (the card meta line with its genre)",
      ...filmsShots.map((name) => `- \`${name}\` (browse, the films filter)`),
      ...seriesShots.map((name) => `- \`${name}\` (browse, the series filter)`),
      "- `browse-rail-focus-375-dark.png`, `browse-rail-focus-900-light.png` (a rail focused and scrolled)",
      "- `browse-rail-arrows-900-light.png` (a poster rail's edge arrows, mid-scroll)",
      "- `browse-partial-375-dark.png`, `browse-partial-900-light.png` (one rail failed, beside the ones that worked)",
      "- `shelf-films-375-dark.png`, `shelf-films-900-light.png` (the filter on home's own URL)",
      ...titleShots.map((name) => `- \`${name}\` (a title page, ask chip; same shot as \`title-ask-*\`, kept for its old name)`),
      "- `title-cast-375-dark.png`, `title-cast-900-light.png` (the cast rail close up)",
      "- `title-cast-arrows-900-light.png` (the cast rail after a forward click; the back arrow is live)",
      "- `title-cast-arrow-focus-900-light.png` (the forward arrow with its keyboard focus ring)",
      "- `title-cast-fallback-375-dark.png`, `title-cast-fallback-900-light.png` (the initials fallback at the rail's end)",
      "- `title-trailers-375-dark.png`, `title-trailers-900-light.png` (the trailer disclosures, closed)",
      "- `title-trailer-open-375-dark.png`, `title-trailer-open-900-light.png` (the first player open)",
      "- `title-trailer-second-375-dark.png` (the second player open, the first closed)",
      "- `title-trailer-single-375-dark.png` (a title with one video)",
      "- `title-no-trailer-375-dark.png` (a title with no playable video)",
      ...tvTitleShots.map((name) => `- \`${name}\` (a series page, with its season list)`),
      "- `title-seasons-375-dark.png`, `title-seasons-hover-375-dark.png` (the season grid close up, and a hovered card)",
      "- `title-seasons-900-light.png`, `title-seasons-hover-900-light.png` (the four-column season grid at 900)",
      "- `title-season-single-375-dark.png` (a one-season series: one card, no heading)",
      ...seasonShots.map((name) => `- \`${name}\` (a season page)`),
      ...seasonAvailabilityShots.map(
        (name) => `- \`${name}\` (a partly owned season: On Plex, Missing, Upcoming on one page)`,
      ),
      "- `title-season-availability-375-dark.png`, `title-season-availability-375-light.png` (a partly owned season card close up)",
      "- `title-season-availability-900-dark.png`, `title-season-availability-900-light.png` (the same card at 900)",
      "- `season-empty-375-dark.png` (a season TMDB has no episodes for)",
      "- `season-unaired-375-dark.png` (a season with unaired episodes, muted)",
      "- `season-error-375-dark.png` (TMDB down, nothing cached)",
      "- `season-stale-375-dark.png` (TMDB down, cached episodes kept)",
      ...episodeShots.map((name) => `- \`${name}\` (an episode page)`),
      "- `episode-no-synopsis-375-dark.png` (an aired episode TMDB has no synopsis for)",
      "- `episode-error-375-dark.png` (an episode whose season cannot be loaded: a retry is offered)",
      ...askShots.map((name) => `- \`${name}\` (a title page, ask chip)`),
      ...stateShots.map(
        (name) => `- \`${name}\` (a title page, ${name.replace(/^title-/, "").replace(/-\d+-\w+\.png$/, "")} chip)`,
      ),
      ...requestShots.map((name) => `- \`${name}\` (the request list)`),
      ...searchShots.map((name) => `- \`${name}\` (search results, local stub)`),
      ...settingsShots.map((name) => `- \`${name}\` (the admin overview, empty)`),
      ...integrationShots.map((name) => `- \`${name}\` (integrations)`),
      ...vaultUnconfiguredShots.map((name) => `- \`${name}\` (the vault before an integration exists)`),
      ...vaultShots.map((name) => `- \`${name}\` (the media vault: counts, genres, on air, popular, Plex-only series, recently added)`),
      ...invitationShots.map((name) => `- \`${name}\` (invitations, empty)`),
      ...setupShots.map((name) => `- \`${name}\` (first run)`),
      "- `settings-overview-populated-375-dark.png`, `settings-overview-populated-900-light.png` (the overview with six requests: four numbers, the status rule, eight weeks, the attention row)",
      "- `settings-test-375-dark.png` (a plain-language connection result)",
      "- `settings-saved-375-dark.png`, `settings-saved-900-light.png` (a saved key, masked)",
      "- `settings-stamp-failed-375-dark.png` (a stored-row test that failed: the stamp takes the danger tone)",
      "- `settings-accounts-375-dark.png`, `settings-accounts-900-light.png` (page one of eleven accounts: ten cards and the shared control)",
      "- `settings-accounts-page2-375-dark.png` (page two: one card, a Previous link and no Next)",
      "- `settings-update-375-dark.png` (the update row naming a newer release, with `Check now` beside it)",
      "- `setup-done-375-dark.png` (the one-time card)",
      "- `search-pending-375-dark.png` (busy)",
      "- `search-empty-375-dark.png` (no results, shelf filter)",
      "- `search-none-375-dark.png`, `search-none-375-light.png` (no results, catalogue search)",
      "- `search-page2-375-dark.png` (page 2 of results)",
      "- `search-error-375-dark.png` (a failed search)",
      "- `browse-unconfigured-375-dark.png` (browse before a key exists)",
      "- `title-busy-375-dark.png` (the busy word, in the chip's own box)",
      ...unconfiguredShots.map((name) => `- \`${name}\` (the list before any integration exists)`),
      ...requestsSetupShots.map((name) => `- \`${name}\` (the admin's one setup step)`),
      ...unsetShots.map((name) => `- \`${name}\` (a title page before the pair is chosen)`),
      ...requestsEmptyShots.map((name) => `- \`${name}\` (nothing asked for yet)`),
            "- `requests-queue-375-dark.png`, `requests-queue-900-light.png` (the admin's approval queue, close up)",
      "- `requests-retry-375-dark.png` (a failed row repaired from the list)",
      "- `account-menu-375-dark.png`, `account-menu-900-light.png` (the account menu open)",
      "",
      "One state is asserted but not photographed: the *unset* sentence a non-admin reads.",
      "Reaching it needs a second sign-in inside the evidence run for one line of text, so",
      "`tests/request-copy.test.ts` pins it instead; the admin's version is `requests-unset-375-dark.png`.",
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
  stub.close();
  await radarrStub.close();
  await sonarrStub.close();
  await updateStub.close();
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