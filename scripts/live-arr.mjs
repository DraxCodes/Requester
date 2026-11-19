import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";

/**
 * The live half of the request evidence: the one script that writes to a real
 * Radarr / Sonarr.
 *
 * The capture run proves what a browser paints against a stub whose answers we
 * chose. It cannot prove the two facts that belong to the real servers: that
 * *this app's* POST body is accepted by Radarr 5.3.6 / Sonarr 3.0.10 with the
 * pair the admin stored, and that a second identical POST is arr's own
 * `*ExistsValidator` 400 leaving one record. This script re-proves those against
 * the operator's instances, then deletes what it added with `deleteFiles=true`.
 *
 * It imports `movieAddBody` / `seriesAddBody` from `src/server/arr/payload.ts` —
 * the functions `addMovie` / `addSeries` call — so the body on the wire is the
 * body the app builds, not a copy that can drift.
 *
 *   node scripts/live-arr.mjs \
 *     --radarr-url http://192.168.1.20:7878 --radarr-key-file <file> \
 *     --sonarr-url http://192.168.1.20:8989 --sonarr-key-file <file> \
 *     --db data/live/requester.db --movie 545611 --series 1399 --confirm-writes
 *
 * **Writes to a real library.** `--confirm-writes` is required; without it every
 * read still runs (status, the stored pair, the lookups) and the script stops
 * before the first POST. `--search` opts into sending the body exactly as the app
 * builds it, which starts a real download; without it the two search booleans are
 * turned off (the council's probe did the same) so the fixture is a row and no
 * download. The run log records which mode ran.
 *
 * **Structure-only output.** The key is read from a file, sent in `X-Api-Key`
 * and never printed; response bodies are never dumped, only named fields. The
 * run log holds booleans, ids, versions and paths — no key, no header, no body.
 *
 * Not part of `npm run capture`, and not run by CI.
 */

// The payload module is TypeScript. Re-run under Node's type stripping so the
// static import below resolves, instead of failing with ERR_UNKNOWN_FILE_EXTENSION.
if (!process.features.typescript) {
  const result = spawnSync(process.execPath, ["--experimental-strip-types", ...process.argv.slice(1)], {
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}
const { movieAddBody, seriesAddBody } = await import("../src/server/arr/payload.ts");

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`--${name} needs a value`);
  return value;
}
const flag = (name) => args.includes(`--${name}`);
function required(name) {
  const value = arg(name);
  if (!value) throw new Error(`required: --${name}`);
  return value;
}

const radarrUrl = required("radarr-url").replace(/\/+$/, "");
const sonarrUrl = required("sonarr-url").replace(/\/+$/, "");
const radarrKeyFile = required("radarr-key-file");
const sonarrKeyFile = required("sonarr-key-file");
const dbPath = required("db");
const movieTmdb = Number(required("movie"));
const seriesTmdb = Number(required("series"));
const tvdb = arg("tvdb") ? Number(arg("tvdb")) : null;
const ambiguousTmdb = arg("ambiguous") ? Number(arg("ambiguous")) : null;
const ambiguousTvdb = arg("ambiguous-tvdb") ? Number(arg("ambiguous-tvdb")) : null;
const search = flag("search");
const confirm = flag("confirm-writes");
const queueWaitMs = Number(arg("queue-wait", "30000"));
const outJson = arg("run-log", join("docs", "evidence", "live-arr-run.json"));
const outReport = arg("report", join("docs", "evidence", "live-arr.md"));

if (!Number.isInteger(movieTmdb) || movieTmdb <= 0) throw new Error("--movie must be a positive TMDB id");
if (!Number.isInteger(seriesTmdb) || seriesTmdb <= 0) throw new Error("--series must be a positive TMDB id");

const run = { startedAt: new Date().toISOString(), search, confirm, checks: [], fixtures: [] };
function check(name, ok, detail = "") {
  run.checks.push({ name, ok, detail });
  process.stdout.write(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}\n`);
}
function skip(name, detail = "") {
  run.checks.push({ name, ok: true, skipped: true, detail });
  process.stdout.write(`  SKIP  ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const keys = { radarr: readFileSync(radarrKeyFile, "utf8").trim(), sonarr: readFileSync(sonarrKeyFile, "utf8").trim() };
check("a key was read for each app", keys.radarr.length > 0 && keys.sonarr.length > 0);

const bases = { radarr: radarrUrl, sonarr: sonarrUrl };

/** One arr call; the key goes in the header and never reaches a log. */
async function arr(type, path, init = {}) {
  const response = await fetch(`${bases[type]}/api/v3${path}`, {
    method: init.method ?? "GET",
    headers: { "X-Api-Key": keys[type], accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: response.status, ok: response.ok, body };
}

const asRecord = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The pair the app stored, read from its own SQLite file. */
function storedDefaults(type) {
  const sqlite = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const row = sqlite
      .prepare('select quality_profile_id as profile, root_folder as folder from "integration" where type = ?')
      .get(type);
    return row && num(row.profile) !== null && typeof row.folder === "string" && row.folder
      ? { qualityProfileId: num(row.profile), rootFolder: row.folder }
      : null;
  } finally {
    sqlite.close();
  }
}

// -- read-only facts ---------------------------------------------------------

const radarrStatus = asRecord((await arr("radarr", "/system/status")).body);
const sonarrStatus = asRecord((await arr("sonarr", "/system/status")).body);
check("both instances answer /system/status", radarrStatus.appName !== undefined && sonarrStatus.appName !== undefined,
  `${radarrStatus.appName ?? "?"} ${radarrStatus.version ?? "?"} / ${sonarrStatus.appName ?? "?"} ${sonarrStatus.version ?? "?"}`);
run.versions = { radarr: radarrStatus.version ?? null, sonarr: sonarrStatus.version ?? null };

const radarrDefaults = storedDefaults("radarr");
const sonarrDefaults = storedDefaults("sonarr");
check("the app has a stored Radarr pair", radarrDefaults !== null,
  radarrDefaults ? `profile ${radarrDefaults.qualityProfileId}, folder ${radarrDefaults.rootFolder}` : "unset");
check("the app has a stored Sonarr pair", sonarrDefaults !== null,
  sonarrDefaults ? `profile ${sonarrDefaults.qualityProfileId}, folder ${sonarrDefaults.rootFolder}` : "unset");
if (!radarrDefaults || !sonarrDefaults) {
  check("nothing was written", false, "save the pair on /requests first");
  finish(1);
}

const radarrProfiles = asArray((await arr("radarr", "/qualityprofile")).body).map((entry) => num(asRecord(entry).id));
const radarrFolders = asArray((await arr("radarr", "/rootfolder")).body).map((entry) => asRecord(entry).path);
const sonarrProfiles = asArray((await arr("sonarr", "/qualityprofile")).body).map((entry) => num(asRecord(entry).id));
const sonarrFolders = asArray((await arr("sonarr", "/rootfolder")).body).map((entry) => asRecord(entry).path);
check(
  "/qualityprofile and /rootfolder match the stored Radarr pair",
  radarrProfiles.includes(radarrDefaults.qualityProfileId) && radarrFolders.includes(radarrDefaults.rootFolder),
  `${radarrProfiles.length} profile(s), ${radarrFolders.length} folder(s)`,
);
check(
  "/qualityprofile and /rootfolder match the stored Sonarr pair",
  sonarrProfiles.includes(sonarrDefaults.qualityProfileId) && sonarrFolders.includes(sonarrDefaults.rootFolder),
  `${sonarrProfiles.length} profile(s), ${sonarrFolders.length} folder(s)`,
);

// Sonarr v4 dropped language profiles; the app resolves one only when present.
const languageProfiles = asArray((await arr("sonarr", "/languageprofile")).body);
const languageProfileId = num(asRecord(languageProfiles[0]).id);

if (ambiguousTmdb !== null) {
  const rows = asArray((await arr("sonarr", `/series/lookup?term=${encodeURIComponent(`tmdb:${ambiguousTmdb}`)}`)).body);
  const first = asRecord(rows[0]);
  check(`tmdb:${ambiguousTmdb} answers on this Sonarr`, rows.length > 0, `${rows.length} row(s)`);
  if (ambiguousTvdb !== null) {
    check(
      `the tvdbId match can pick ${ambiguousTvdb} out of the lineup`,
      rows.some((row) => num(asRecord(row).tvdbId) === ambiguousTvdb) &&
        (rows.length === 1 || num(first.tvdbId) !== ambiguousTvdb),
      `${rows.length} row(s), first tvdbId ${first.tvdbId ?? "absent"}`,
    );
  }
}

// -- the film ----------------------------------------------------------------

const movieLookup = asArray(
  (await arr("radarr", `/movie/lookup?term=${encodeURIComponent(`tmdb:${movieTmdb}`)}`)).body,
);
const movieDraft = movieLookup.map(asRecord).find((entry) => num(entry.tmdbId) === movieTmdb) ?? null;
check("Radarr's tmdb: lookup returns the film", movieDraft !== null, `tmdb ${movieTmdb}`);

const movieBody = movieDraft
  ? movieAddBody(movieDraft, { qualityProfileId: radarrDefaults.qualityProfileId, rootFolder: radarrDefaults.rootFolder, languageProfileId: null })
  : null;
if (movieBody && !search) movieBody.addOptions = { ...asRecord(movieBody.addOptions), searchForMovie: false };

if (!confirm) {
  skip("the film add, repeat, queue and delete", "dry run: pass --confirm-writes to write");
  skip("the series add, repeat and delete", "dry run: pass --confirm-writes to write");
  run.planned = {
    movieKeys: movieBody ? Object.keys(movieBody) : [],
    movieAddOptions: movieBody ? asRecord(movieBody.addOptions) : null,
  };
  // A dry run that failed a read-only check must not exit 0: an operator may
  // gate the real run on this exit code.
  finish(run.checks.some((entry) => !entry.ok) ? 1 : 0);
}

// Anything from here writes. The try/finally is the promise in
// docs/evidence/live-arr.md: a run that throws, or times out, still deletes the
// fixtures it added and still writes the log that says what it touched.
let seriesTvdbId = null;
try {
  const movieAdd = movieBody ? await arr("radarr", "/movie", { method: "POST", body: movieBody }) : null;
  const movieId = num(asRecord(movieAdd?.body).id);
  check(
    "the app's film body is accepted (201) with an id",
    movieAdd?.status === 201 && movieId !== null,
    `status ${movieAdd?.status ?? "none"}, id ${movieId ?? "none"}`,
  );
  if (movieId !== null) run.fixtures.push({ type: "radarr", id: movieId, tmdb: movieTmdb });

  if (movieId !== null) {
    const stored = asRecord((await arr("radarr", `/movie/${movieId}`)).body);
    check(
      "the stored film carries the admin's pair",
      num(stored.qualityProfileId) === radarrDefaults.qualityProfileId && stored.rootFolderPath === radarrDefaults.rootFolder,
      `profile ${stored.qualityProfileId ?? "?"}, folder ${stored.rootFolderPath ?? "?"}`,
    );
    check("the film is monitored and has no file yet", stored.monitored === true && stored.hasFile !== true);

    const repeat = movieBody ? await arr("radarr", "/movie", { method: "POST", body: movieBody }) : null;
    check(
      "a repeat film add is arr's ExistsValidator 400",
      repeat?.status === 400 && JSON.stringify(Array.isArray(repeat.body) ? repeat.body : []).includes("MovieExistsValidator"),
      `status ${repeat?.status ?? "none"}`,
    );
    const library = asArray((await arr("radarr", `/movie?tmdbId=${movieTmdb}`)).body);
    check("the repeat left exactly one film record", library.length === 1 && num(asRecord(library[0]).id) === movieId, `${library.length} record(s)`);

    if (search) {
      const started = Date.now();
      let queued = false;
      while (Date.now() - started < queueWaitMs) {
        const queue = asRecord((await arr("radarr", `/queue?page=1&pageSize=10&includeMovie=true&movieIds=${movieId}`)).body);
        if ((num(queue.totalRecords) ?? 0) > 0) {
          queued = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      run.queueMs = Date.now() - started;
      check("the queue row appears and is found by the arr id", queued, `after ${run.queueMs} ms`);
    } else {
      skip("the queue row", "search is off: a row cannot download");
    }
  }

  // -- the series --------------------------------------------------------------

  const seriesLookup = asArray(
    (await arr("sonarr", `/series/lookup?term=${encodeURIComponent(`tmdb:${seriesTmdb}`)}`)).body,
  );
  const candidates = seriesLookup.map(asRecord).filter((entry) => typeof entry.title === "string" && num(entry.tvdbId) !== null);
  // Without a cached tvdbId the app takes the first row; --tvdb lets the operator
  // pin the ambiguity case and prove the match, which is what the app does.
  const seriesDraft = (tvdb === null ? candidates[0] : candidates.find((entry) => num(entry.tvdbId) === tvdb)) ?? null;
  check(
    "Sonarr's tmdb: lookup returns the series",
    seriesDraft !== null,
    tvdb === null ? `${candidates.length} candidate(s)` : `${candidates.length} candidate(s), matched tvdb ${tvdb}`,
  );

  const seriesBody = seriesDraft
    ? seriesAddBody(seriesDraft, {
        qualityProfileId: sonarrDefaults.qualityProfileId,
        rootFolder: sonarrDefaults.rootFolder,
        languageProfileId,
      })
    : null;
  if (seriesBody && !search) seriesBody.addOptions = { ...asRecord(seriesBody.addOptions), searchForMissingEpisodes: false };

  const seriesAdd = seriesBody ? await arr("sonarr", "/series", { method: "POST", body: seriesBody }) : null;
  const seriesId = num(asRecord(seriesAdd?.body).id);
  check(
    "the app's series body is accepted (201) with an id",
    seriesAdd?.status === 201 && seriesId !== null,
    `status ${seriesAdd?.status ?? "none"}, id ${seriesId ?? "none"}`,
  );
  if (seriesId !== null) run.fixtures.push({ type: "sonarr", id: seriesId, tmdb: seriesTmdb });

  if (seriesId !== null && seriesDraft) {
    const stored = asRecord((await arr("sonarr", `/series/${seriesId}`)).body);
    check(
      "the stored series carries the admin's pair and the matched tvdbId",
      num(stored.qualityProfileId) === sonarrDefaults.qualityProfileId &&
        stored.rootFolderPath === sonarrDefaults.rootFolder &&
        num(stored.tvdbId) === num(seriesDraft.tvdbId),
      `profile ${stored.qualityProfileId ?? "?"}, folder ${stored.rootFolderPath ?? "?"}, tvdbId ${stored.tvdbId ?? "?"}`,
    );
    const statistics = asRecord(stored.statistics);
    check(
      "a new series has no episode files yet",
      (num(statistics.episodeFileCount) ?? 0) === 0,
      `${statistics.episodeFileCount ?? 0}/${statistics.totalEpisodeCount ?? 0}`,
    );

    const repeat = seriesBody ? await arr("sonarr", "/series", { method: "POST", body: seriesBody }) : null;
    check(
      "a repeat series add is arr's ExistsValidator 400",
      repeat?.status === 400 && JSON.stringify(Array.isArray(repeat.body) ? repeat.body : []).includes("SeriesExistsValidator"),
      `status ${repeat?.status ?? "none"}`,
    );
    const library = asArray((await arr("sonarr", `/series?tvdbId=${num(seriesDraft.tvdbId)}`)).body);
    check("the repeat left exactly one series record", library.length === 1 && num(asRecord(library[0]).id) === seriesId, `${library.length} record(s)`);
    seriesTvdbId = num(seriesDraft.tvdbId);
  }
} catch (error) {
  check("the run finished without an exception", false, String(error?.message ?? error));
} finally {
  await cleanupFixtures(seriesTvdbId);
}

run.finishedAt = new Date().toISOString();
finish(run.checks.some((entry) => !entry.ok) ? 1 : 0);

// -- cleanup -----------------------------------------------------------------
// Called from the finally above: a run that throws or times out still deletes
// the fixtures it created, and still writes the log that records what it
// touched. Cleanup's own failure is recorded, not thrown, so the report is
// written either way.

async function cleanupFixtures(tvdbId) {
  try {
    for (const fixture of run.fixtures.splice(0)) {
      const path = fixture.type === "radarr" ? `/movie/${fixture.id}` : `/series/${fixture.id}`;
      const deleted = await arr(fixture.type, `${path}?deleteFiles=true&addImportExclusion=false`, { method: "DELETE" });
      check(
        `the ${fixture.type === "radarr" ? "film" : "series"} fixture is deleted with its files`,
        deleted.status === 200 || deleted.status === 204,
        `status ${deleted.status}`,
      );
    }

    const radarrGone = asArray((await arr("radarr", `/movie?tmdbId=${movieTmdb}`)).body);
    const sonarrGone = asArray((await arr("sonarr", `/series?tvdbId=${tvdbId ?? 0}`)).body);
    check(
      "both fixtures are gone from their libraries",
      radarrGone.length === 0 && sonarrGone.length === 0,
      `${radarrGone.length} film(s), ${sonarrGone.length} series`,
    );
  } catch (error) {
    check("cleanup finished without an exception", false, String(error?.message ?? error));
  }
}

// -- report ------------------------------------------------------------------

function finish(exitCode) {
  run.passed = run.checks.filter((entry) => entry.ok).length;
  run.failed = run.checks.filter((entry) => !entry.ok).length;
  run.skipped = run.checks.filter((entry) => entry.skipped).length;
  run.total = run.checks.length;
  run.ok = run.failed === 0;
  writeFileSync(outJson, `${JSON.stringify(run, null, 2)}\n`);

  // The report is rendered from the log, so it cannot claim more than the run did.
  const lines = [
    "# Live Radarr / Sonarr pass",
    "",
    `Generated ${run.finishedAt ?? run.startedAt} by \`scripts/live-arr.mjs\`. **Structure only:** no key,`,
    "header or response body appears here; each row is one named check from the run log.",
    "",
    `- Radarr: ${run.versions?.radarr ?? "unknown"}`,
    `- Sonarr: ${run.versions?.sonarr ?? "unknown"}`,
    `- Search on add: ${search ? "yes (a real download starts)" : "no (the fixture is a row only)"}`,
    `- Result: **${run.passed}/${run.total} passed**, ${run.failed} failed, ${run.skipped} skipped`,
    "",
    "| Check | Result | Detail |",
    "| --- | --- | --- |",
    ...run.checks.map(
      (entry) =>
        `| ${entry.name} | ${entry.skipped ? "skipped" : entry.ok ? "pass" : "**FAIL**"} | ${String(entry.detail).replace(/\|/g, "\\|")} |`,
    ),
    "",
  ];
  writeFileSync(outReport, lines.join("\n"));

  console.log(JSON.stringify({ ok: run.ok, dryRun: !confirm, passed: run.passed, failed: run.failed, total: run.total, runLog: outJson }, null, 2));
  for (const entry of run.checks) if (!entry.ok) console.log(`FAIL ${entry.name} ${entry.detail}`);
  process.exit(exitCode);
}