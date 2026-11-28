# Plex API: identity, JSON and pagination

Written 2026-11-28 against the Plex 1.4x media-server API, from the shapes
`src/server/library/plex.ts` parses. The capture stub (`scripts/plex-stub.mjs`) mirrors
these; the manual live probe is still pending, so treat this as the app's contract with
Plex rather than a field report from a real server.

## A TMDB id is not where it looks

`GET /library/sections/{key}/all` returns items with **two** different `guid`-ish fields:

```json
{
  "ratingKey": "791373",
  "guid": "com.plexapp.agents.themoviedb://791373?lang=en",
  "Guid": [
    { "id": "imdb://tt12361974" },
    { "id": "tmdb://791373" }
  ]
}
```

The top-level `guid` is the *agent* GUID and its format depends on the agent that matched
the item; on a legacy agent it is not even a TMDB number. The reliable identity is
`Guid[].id` with the literal prefix `tmdb://`.

`Guid` is **only present when the request asks for it**: send `includeGuids=1`. Without it
the array is missing and every item looks unowned. The parser must skip items with no
`tmdb://` entry rather than fall back to `title`/`year` — two different films share both.

## Ask for JSON

Plex answers XML by default. Send `Accept: application/json`; the body is then
`{ "MediaContainer": { ... } }` rather than a translated document.

## Pagination is body-counted, not header-counted

Send `X-Plex-Container-Start` and `X-Plex-Container-Size` as **query parameters**. The
response reports `MediaContainer.totalSize` in the JSON body — there is no
`X-Plex-Container-Total-Size` response header to read, whatever the request parameter name
suggests. Stop when a page is empty, when the returned `Metadata` array is empty, or when
the row count reaches `totalSize`.

Section discovery is `GET /library/sections` → `MediaContainer.Directory[]` with
`type: "movie" | "show" | "artist" | "photo" | ...`. Keep `movie` and `show` only.

## Shows without episodes

A show carries `leafCount` (episode count) when Plex knows it. A show with
`leafCount: 0` is an empty series and should not count as owned; a **missing** `leafCount`
is not zero, and the show should count, because Plex omitted the field.

## Episodes come from the same section, with `type=4`

One request per page of 500 episodes for the whole show section, not one per season:

```
GET /library/sections/{showSectionKey}/all?includeGuids=1&type=4
```

Each row is an episode with:

```json
{
  "ratingKey": "12345",
  "type": "episode",
  "grandparentRatingKey": "791373",
  "parentIndex": 1,
  "index": 4
}
```

`grandparentRatingKey` is the **series'** `ratingKey`, not its TMDB id. Resolve it through a
map built from the `type=2` sweep of the same section; a show Plex could not match to a
TMDB GUID has no identity for its episodes, so drop those rows rather than guess. An
episode with no `parentIndex` or `index` is not a numbered episode and is skipped too.

Two traps:

- `type` is a query parameter. Without it Plex defaults to the section's own type, so a
  `type=4` request that forgot the parameter would return shows and look like an empty
  episode index.
- `parentIndex`/`index` are Plex's numbering, which can be **absolute** for anime (season 0
  or 1, episode 1..1000) while TMDB numbers within a season. The index then does not line
  up, and a season page can claim episodes missing that are present under another number.
  The title-level tag is unaffected; TVDB GUIDs are the future fix, not a title match.

## Token

The token is a request header, never a query parameter:

```
X-Plex-Token: <token>
```

Finding it: Plex Web → any title → ⋯ → Get Info → View XML; the token is the
`X-Plex-Token` value in the new tab's address. The app's settings form says this and links
to Plex's article. Never put a real token in a note, a test or the capture.