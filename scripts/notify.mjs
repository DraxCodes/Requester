#!/usr/bin/env node
/**
 * Posts one line of progress to a Discord webhook, with a screenshot by default.
 *
 *   npm run notify -- "Task 3: image proxy allowlist test added"
 *   npm run notify -- "Task 3: proxy rejection logged" none
 *   npm run notify -- "Task 3: poster wall renders" docs/evidence/wall-900-dark.png
 *
 * With no image path it attaches the newest *-900-*.png from docs/evidence, so a
 * ping still shows the layout. Desktop width on purpose: the 375-wide captures
 * are the mobile requirement check and read as a phone column in a chat window.
 * Pass `none` as the second argument for a text-only ping: a backend change has
 * no screenshot to show, and the default would otherwise attach an old one.
 *
 * Positional, not flags: `npm run` treats `--image value` as its own config and
 * drops it, so the attachment silently became part of the message text. Any
 * other `--option` is rejected rather than posted, which is what used to happen
 * to `--help`.
 *
 * The webhook URL is a bearer credential: anybody holding it can post to the
 * channel. It is read from DISCORD_WEBHOOK_URL, which lives in .env (gitignored,
 * and excluded from the build context by .dockerignore). This script never
 * prints it, and never sends it anywhere except the host in the URL you set.
 *
 * Exit codes: 0 posted, 1 not configured or failed. A missing webhook is not an
 * error worth breaking a build over, so callers may ignore it.
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MIME_BY_EXTENSION = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const USAGE = 'usage: npm run notify -- "message" [image.png | none]';

/**
 * First positional is the message, second is an optional image path or `none`.
 * `--image <path>` is still accepted for direct `node scripts/notify.mjs` use,
 * but must not be relied on through `npm run`.
 *
 * Returns `{ help: true }` or `{ unknown: "<flag>" }` rather than treating those
 * tokens as message text. Posting `--help` to the team channel is a worse
 * outcome than refusing to run.
 */
export function parseArgs(argv) {
  const positional = [];
  let image = null;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--image") {
      image = argv[index + 1] ?? null;
      index += 1;
      continue;
    }
    if (argument === "--help" || argument === "-h") return { help: true };
    if (argument.startsWith("--")) return { unknown: argument };

    positional.push(argument);
  }

  return { message: (positional[0] ?? "").trim(), image: image ?? positional[1] ?? null };
}

const EVIDENCE_DIR = "docs/evidence";

/**
 * Picks the newest desktop-width render, ignoring the 375-wide mobile ones.
 *
 * Pings attach a screenshot so a glance at Discord shows the change, and at 375
 * the layout is a phone column: fine for checking the mobile requirement, useless
 * for seeing a poster wall. Desktop renders are the 900-wide capture outputs.
 *
 * The matcher is the documented `*-900-*.png`, not just `-900-light`: a theme
 * name with more than one token (`wall-900-dark-v2.png`) is still a desktop
 * render, and silently skipping it would attach an older file instead.
 *
 * Pure and exported so the choice can be tested without touching the network.
 */
export function pickNewestDesktop(entries) {
  const desktop = entries.filter((entry) => /-900-[^\\/]+\.png$/i.test(entry.name));
  if (desktop.length === 0) return null;

  return desktop.sort(
    (a, b) =>
      b.modifiedMs - a.modifiedMs ||
      // `npm run capture` writes light and dark in the same second, so mtime
      // cannot separate them. Dark is the default theme, so it wins the tie; the
      // name then breaks any remaining tie, so the pick never depends on the
      // order the directory happened to return.
      Number(b.name.toLowerCase().includes("-dark")) -
        Number(a.name.toLowerCase().includes("-dark")) ||
      a.name.localeCompare(b.name),
  )[0].name;
}

async function newestDesktopEvidence(directory = EVIDENCE_DIR) {
  const { readdir, stat } = await import("node:fs/promises");
  let names;
  try {
    names = await readdir(directory);
  } catch {
    return null;
  }

  const entries = await Promise.all(
    names
      .filter((name) => name.toLowerCase().endsWith(".png"))
      .map(async (name) => {
        try {
          return { name, modifiedMs: (await stat(`${directory}/${name}`)).mtimeMs };
        } catch {
          // A concurrent `npm run capture` may be rewriting the directory.
          return null;
        }
      }),
  );

  const picked = pickNewestDesktop(entries.filter((entry) => entry !== null));
  return picked ? `${directory}/${picked}` : null;
}

function fail(reason) {
  process.stderr.write(`[notify] ${reason}\n`);
  process.exit(1);
}

async function main() {
  // Arguments are checked before the webhook, so a bare call reports what it is
  // missing rather than that it is not configured.
  const parsed = parseArgs(process.argv.slice(2));

  if (parsed.help) {
    process.stdout.write(`[notify] ${USAGE}\n`);
    return;
  }
  if (parsed.unknown) {
    fail(`Unsupported option: ${parsed.unknown}. ${USAGE}`);
  }
  if (!parsed.message) {
    fail(`Nothing to send: a message is required. ${USAGE}`);
  }

  const webhook = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (!webhook) {
    process.stderr.write(
      "[notify] DISCORD_WEBHOOK_URL is not set; skipping. Add it to .env to receive progress pings.\n",
    );
    process.exit(1);
  }

  let url;
  try {
    url = new URL(webhook);
  } catch {
    fail("DISCORD_WEBHOOK_URL is not a valid URL.");
  }
  if (url.protocol !== "https:") fail("DISCORD_WEBHOOK_URL must use https.");

  // `none` opts out of the default screenshot; saying nothing means "pick the
  // newest desktop render". The message is required above, so a defaulted image
  // can never become the text.
  const message = parsed.message;
  const noImage = parsed.image === "none";
  const image = noImage ? null : (parsed.image ?? (await newestDesktopEvidence()));
  if (!noImage && !parsed.image && !image) {
    process.stderr.write(
      "[notify] no 900-wide render in docs/evidence; sending text only. Run `npm run capture` to refresh it.\n",
    );
  }

  let body;
  if (image) {
    const { readFile, stat } = await import("node:fs/promises");
    // `lastIndexOf` returns -1 for a path with no extension, and slicing by that
    // yields the last character: `npm run notify -- Task 3 done` used to fail
    // with "Unsupported image type: 3".
    const dot = image.lastIndexOf(".");
    const extension = dot === -1 ? "" : image.slice(dot).toLowerCase();
    const contentType = MIME_BY_EXTENSION[extension];
    if (!contentType) {
      fail(
        `Unsupported image type: ${extension || "(no extension)"} in ${image}. ` +
          `Use one of ${Object.keys(MIME_BY_EXTENSION).join(", ")}.`,
      );
    }

    let bytes;
    try {
      // `stat` rejects for a missing file before `isFile()` can run, so both
      // calls are guarded together: a typo'd path must not surface as a raw
      // ENOENT carrying an absolute path and no next step.
      if (!(await stat(image)).isFile()) fail(`Not a file: ${image}`);
      bytes = await readFile(image);
    } catch (error) {
      fail(
        error?.code === "ENOENT"
          ? `Image not found: ${image}. Run \`npm run capture\`, or pass a path that exists.`
          : `Cannot read ${image}: ${error?.code ?? error?.message ?? "unknown error"}.`,
      );
    }

    if (bytes.byteLength > MAX_IMAGE_BYTES) fail(`Image is larger than 8 MB: ${image}`);

    body = new FormData();
    body.append("payload_json", JSON.stringify({ content: message }));
    body.append("files[0]", new Blob([bytes], { type: contentType }), image.split(/[\\/]/).pop());
  } else {
    body = new FormData();
    body.append("payload_json", JSON.stringify({ content: message }));
  }

  let response;
  try {
    // `wait` makes Discord confirm the message was stored before we report success.
    response = await fetch(`${url.origin}${url.pathname}?wait=true`, {
      method: "POST",
      body,
      // A webhook URL that redirects is not something Discord does, and
      // following one would send the request somewhere the operator never named.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    fail(`request failed: ${error?.name === "TimeoutError" ? "timed out" : "network error"}`);
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    fail(`Discord returned ${response.status}${detail ? `: ${detail}` : ""}`);
  }

  const payload = await response.json().catch(() => null);
  const attached = Array.isArray(payload?.attachments) ? payload.attachments.length : 0;

  // `wait=true` echoes the stored message, so this is proof of delivery rather
  // than an assumption that a 200 means the image went with it.
  if (image && attached === 0) {
    fail("Discord accepted the message but stored no attachment.");
  }

  process.stdout.write(
    `[notify] sent${attached ? ` with ${attached} attachment${attached === 1 ? "" : "s"} (${image.split(/[\\/]/).pop()})` : ""}\n`,
  );
}

// Run only when invoked as a program, so the argument parser can be imported by
// a test without posting anything or exiting the test runner.
const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((error) => fail(error?.message ?? "unknown error"));
}