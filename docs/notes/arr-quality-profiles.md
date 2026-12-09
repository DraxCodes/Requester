# Quality profiles: what a preset can and cannot say

**Written against:** 2026-12-09 — Radarr/Sonarr v3 API as this app reads it. Code:
`src/server/arr/presets.ts` and `src/app/(app)/settings/integrations/presets-form.tsx`.

## The resource

`GET` / `POST /api/v3/qualityprofile`:

```json
{ "id": 4, "name": "1080p · efficient", "upgradeAllowed": true, "cutoff": 8,
  "items": [ { "quality": { "id": 8 }, "allowed": true } ] }
```

`cutoff` is the quality id arr stops upgrading at; `items` lists the qualities with an allowed
flag. The app sends every quality the instance defines, allowed or not, so the profile is complete
rather than a fragment arr has to interpret.

## Two facts the roadmap's phrasing got wrong

1. **There is no per-profile size cap.** `maxSize` (MB per minute) lives on
   `/api/v3/qualitydefinition` and is global: one number per quality for the whole instance. A
   "1080p · 10 GB cap" profile cannot be created as a profile — capping means editing the quality
   definitions, which changes every profile that allows those qualities. Presets select qualities;
   they do not cap bytes. The estimator reads those global numbers, so a preset's real cost is
   whatever the definitions say.
2. **Ids belong to the instance, names do not.** A preset is written by matching `quality.name`
   (`WEBDL-1080p`, `Bluray-720p`, …) against `/qualitydefinition`, so an instance without 2160p
   definitions still gets a correct 1080p profile. Hard-coded ids would silently select the wrong
   quality on a different install.

## What is deliberately omitted

`language` is not sent. Sonarr v4 and Radarr differ on whether a profile carries one, and arr
applies its own default when the field is absent. A guessed language id could quietly restrict
releases to one language.

## Not verified in this session

No live arr was written to — the POST bodies are covered by a stub, not by a real instance. The
body shape is the resource's own, and the first real "Add the presets" click on Radarr/Sonarr is
the confirmation. If arr rejects a body, the action names the preset that failed and the failure
enum, and nothing is retried automatically.
