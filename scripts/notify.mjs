#!/usr/bin/env node
/**
 * Posts one line of progress to a Discord webhook, optionally with a screenshot.
 *
 *   npm run notify -- "Task 3: image proxy allowlist test added" docs/evidence/empty-375-dark.png
 *
 * Positional, not flags: `npm run` treats `--image value` as its own config and
 * drops it, so the attachment silently became part of the message text.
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

/**
 * First positional is the message, second is an optional image path.
 * `--image <path>` is still accepted for direct `node scripts/notify.mjs` use,
 * but must not be relied on through `npm run`.
 */
export function parseArgs(argv) {
  const positional = [];
  let image = null;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--image") {
      image = argv[index + 1] ?? null;
      index += 1;
    } else {
      positional.push(argument);
    }
  }

  return { message: (positional[0] ?? "").trim(), image: image ?? positional[1] ?? null };
}

function fail(reason) {
  process.stderr.write(`[notify] ${reason}\n`);
  process.exit(1);
}

async function main() {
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

  const { message, image } = parseArgs(process.argv.slice(2));

  let body;
  if (image) {
    const { readFile, stat } = await import("node:fs/promises");
    const extension = image.slice(image.lastIndexOf(".")).toLowerCase();
    const contentType = MIME_BY_EXTENSION[extension];
    if (!contentType) fail(`Unsupported image type: ${extension}`);
    if (!(await stat(image)).isFile()) fail(`Not a file: ${image}`);
    const bytes = await readFile(image);
    if (bytes.byteLength > MAX_IMAGE_BYTES) fail(`Image is larger than 8 MB: ${image}`);

    body = new FormData();
    body.append("payload_json", JSON.stringify({ content: message || image }));
    body.append("files[0]", new Blob([bytes], { type: contentType }), image.split(/[\\/]/).pop());
  } else {
    if (!message) fail("Nothing to send: pass a message, or use --image.");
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

  process.stdout.write(`[notify] sent${attached ? ` with ${attached} attachment${attached === 1 ? "" : "s"}` : ""}\n`);
}

// Run only when invoked as a program, so the argument parser can be imported by
// a test without posting anything or exiting the test runner.
const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((error) => fail(error?.message ?? "unknown error"));
}