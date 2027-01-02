# Capture pipeline v2

Capture v2 is the canonical ingestion boundary for web paste, PWA share, mobile share integrations, and manual saves.

## Runtime flow

1. A client sends `captureBookmark` with a UUID `requestId`, source payload, surface, and client timestamp.
2. The callable validates the strict shared schema and transactionally writes an owner-readable capture receipt plus a server-only job. Reusing a request ID returns the stored response and cannot enqueue a second job.
3. `onCaptureJobCreated` performs extraction and resolution outside the share-sheet acknowledgement window.
4. The worker writes a Bookmark v2 document and changes the capture response to `saved`, `needs_selection`, `unresolved`, or `duplicate`. A post that names several titles becomes a list to choose from instead (see `shared-posts.md`).
5. A client can observe `users/{uid}/captures/{captureId}`. Candidate choices go through `confirmCandidate`; the callable verifies that the candidate was actually offered for that capture before writing protected resolution fields.

`processing` is the acknowledgement-only state. Terminal responses use the four product outcomes above. Web paste, PWA share, and manual save now use this path. The Expo mobile package exposes the same callable contract for the native share-intent integration.

## Trust boundary

- Browser and mobile clients submit raw URL/title/text only; they do not write provider matches or resolution fields.
- URL fetches reject embedded credentials, non-HTTP schemes, non-standard ports, local hostnames, and any hostname with a private, loopback, link-local, documentation, metadata, or otherwise non-public DNS answer.
- The outbound connection is pinned to the validated DNS answer. Every redirect is parsed and validated again, with a maximum of five redirects.
- Fetches use an explicit user agent, fixed connect/total timeouts, an allowlist of text/JSON content types, `Accept-Encoding: identity`, and a two MiB streamed response limit.
- Extraction never executes page JavaScript.
- Capture jobs and resolution events are server-only in Firestore rules; owners can read only their capture receipts.

## Matching policy

The canonical boundaries are deterministic and tested with labeled fixtures:

- score `>= 0.90`: automatic match
- score `0.65–0.899`: user selection
- score `< 0.65`: unresolved draft

Scores retain title, year, and media-type components for diagnosis. Provider fixtures live under `functions/src/fixtures/providers/v1` and cover valid, missing metadata, redirect, region restriction, deleted content, rate limiting, markup change, and malicious input cases.

## When the text does not name the title

With a `GEMINI_API_KEY`, a link whose text gives no certain match is also looked at (`functions/src/extraction/recognise.ts`). Gemini gets the post's public cover picture and caption, or for YouTube the first 150 seconds of the public video. Instagram, Facebook and TikTok do not offer the video itself, so only their cover is used. TikTok's official oEmbed answer no longer has a caption or cover (checked 2026-12-31), and its embed page is an empty player (checked 2027-01-02), so a TikTok link without shared text stays unidentified until a screenshot is added. Nothing is downloaded around a login or a block.

- A screenshot shared from Android goes the same way, for posts that no link can describe. The phone makes it a JPEG of at most 1280 pixels and keeps it until the server has it. The server stores it only in the capture job and deletes it when the job ends.
- A screenshot can also be added to an item that has no title yet ("Add screenshot", in the app and on the website). `retryExtraction` then looks at the picture instead of the link and keeps nothing of it. A picture without a title changes nothing.
- The answer is only a suggestion of a name. Every title is looked up on TMDB, and details always come from there.
- It is matched automatically only when the post itself names one title, in writing or speech, and TMDB has exactly that title. A title known from a scene or an actor is offered as a choice.
- A named title that TMDB lacks is accepted when exactly one English Wikipedia article has that name and says it is a film or series of that year. Such an item has no genres and `resolution.provider` is null.
- Without a key, or when the free amount is used up, the link is saved as before. "Find missing details" tries again later.
- On the free tier Google may use what is sent to improve its products. Only public post content is sent, plus the text shared with it. No account details are sent.

## Duplicates

Each saved source and each matched title owns one key document at `users/{uid}/captureKeys/{sha256}`, written in the same transaction as the bookmark. Two captures of the same thing can therefore never both create an item, even at the same moment. A duplicate capture keeps its own receipt, so the history still shows how it arrived.

## Correcting a match

`selectResolutionCandidate`, `retryExtraction` and `searchTitles` let a person choose, reject, retry or search. The server loads title details itself and never trusts details sent by a client. A match the person confirmed is never replaced by an automatic one.

## Ways in

| Surface | Where it starts |
| --- | --- |
| `android_share` | Android share sheet, stored on the phone first (see `android.md`) |
| `pwa_share`, `web_paste`, `manual` | Web app, and Add in the Android app |
| `import` | IMDb CSV, or the saved-items files from an Instagram or Facebook data download |
| `instagram_*`, `facebook_*`, `tiktok_dm` | Verified platform webhook only (see `social-accounts.md`) |

`captureShare` stays exported for old clients. Nothing in this repository calls it.

## Items saved before this pipeline

`retroactivePipeline` (every 4 hours, 100 items a run) looks up each older item once: it brings the item to the v2 shape, keeps the original in `bookmarkMigrationBackups`, reads its link and fills in the title, genres and poster. "Find missing details" in the library does the same at once through `retryExtraction`. An item without a confident match keeps its own title and picture. Titles the person confirmed only get missing details added, and items kept as a link are skipped by the scheduled run. `resolution.version` 2 marks an item that has been looked up.

## Titles typed by hand

The app's Add screen and the website's `/new` look a typed title up with `searchTitles` and save nothing until the person picks. A picked title is saved by its TMDB page (`titlePage`), so it can't end as another title with the same name. When none is right, the request carries `asTyped: true`: the title is kept as written, is not looked up, and is not asked about again. Without a connection there is nothing to search in, so the app queues the typed title as before.

`asTyped` needs the backend first. An older one refuses the request.
