# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What Reiverr is

Reiverr 2.0 is a TV-first media UI: TMDB discovery plus playback of local media that the built-in requests and torrent downloads put on disk, driven with a remote/d-pad and required to run on old TV browsers (Tizen 5.5, roughly Chromium 69). That target shapes most frontend decisions below. `README.md` is the user-facing doc.

## Workspaces

| Path        | Package            | Role                                                                                          |
| ----------- | ------------------ | --------------------------------------------------------------------------------------------- |
| `frontend/` | `reiverr-frontend` | Svelte 5 + Vite 8 + Tailwind 3 single-page app (no SvelteKit)                                 |
| `backend/`  | `reiverr-backend`  | NestJS 12 (ES modules) + MikroORM 7 + SQLite API on port 9494; also serves the built frontend |
| `tizen/`    | -                  | Samsung TV packaging (Docker + `install.sh`); `webos/` is a prebuilt bundle only              |
| `android/`  | -                  | Android TV / Fire TV packaging: a WebView app, built and signed in Docker (`package.sh`)      |

## Commands

Run from the repo root unless noted. Node >= 22.17 (MikroORM 7 and its SQLite driver need it; the Docker images use Node 24).

```sh
npm install                      # installs both workspaces (the Dockerfile does only this)
npm run build                    # backend -> frontend (order matters, see below)
npm run dev:backend              # nest --watch with NODE_ENV=development on :9494
npm run dev                      # vite dev server on :5173
npm run start:prod               # node backend/dist/src/main (pending migrations are applied at boot)
npm run lint                     # frontend: prettier --check + eslint; backend: eslint --fix (it rewrites files)
npm run format                   # prettier --write in both
npm test                         # frontend vitest + backend vitest
npm run generate:backend-openapi # regenerate the frontend API client from backend/swagger-spec.json
npm run build:tizen              # docker build of the Samsung TV app into tizen/Reiverr.wgt, signed with the Tizen SDK's generic developer certificate
npm run deploy:tizen <TV_IP>     # the same, then sdb install; a password after the IP signs with tizen/certificates/author.p12 and distributor.p12
npm run build:android            # docker build of the Android TV app into android/Reiverr.apk, signed with android/keystore
npm run deploy:android <TV_IP>   # the same, then adb install over the network
docker compose -f docker-compose.dev.yml up --build # frontend and backend in containers with live reload
```

Per workspace:

```sh
npm run build -w backend                        # nest build; doubles as the backend type check
npm run check -w frontend                       # svelte-check (frontend type check)
npm run build:here -w frontend                  # build into frontend/dist (what the dev backend serves)
npm run build:tizen -w frontend                 # VITE_PLATFORM=tv build into frontend/dist.tizen

cd backend && npx vitest run src/path/to/file.spec.ts # single unit test (pattern src/**/*.spec.ts)
cd backend && npm run test:e2e                        # test/*.e2e-spec.ts via supertest, on an in-memory database
cd frontend && npx vitest run src/path/to/file.spec.ts # single component spec (pattern src/**/*.spec.ts, jsdom)
cd frontend && npm run test:e2e                       # playwright, tests/test.ts
```

Test coverage is thin: the backend has unit specs for pure helpers and for a few services on an in-memory database, `test/downloads.e2e-spec.ts` boots the whole app with a fake torrent engine and a fake Torznab server, `test/invariants.ts` (`assertInvariants(em)`) has what holds between the rows of requests, the library and downloads once the jobs have run (a binding has a file, a torrent item or an error, its request exists, its file is indexed, its torrent item is wanted, a wanted torrent item is waited for, a file is held exactly when a binding has it), as queries that select the rows that break a rule, run after every case of that e2e spec and of `requests/fulfilment.service.spec.ts` (`requests/release-selection.service.spec.ts` has the release selection on fake indexers): a new rule between the modules goes there, the frontend has component specs for the focus system and the modal stack (`Container.spec.ts`, `Tab/Tab.spec.ts`, `Modal/ModalStackProvider.spec.ts`) and a spec of the scroll helpers on fake frames (`lib/scroll-into-view.spec.ts`: an element does the scroll asked for last, so an instant scroll ends a smooth one that runs or waits for its first frame), and the playwright test targets a page that does not exist. Do not rely on the test commands to validate a change; use the type checks and run the app.

Migrations (run inside `backend/`; the MikroORM CLI loads the TypeScript sources directly through `@oxc-node/core`, no build needed):

```sh
npm run migration:create   # entity diff against src/migrations/.snapshot-reiverr.json -> src/migrations/Migration<timestamp>.ts
npm run migration:up       # apply pending migrations to the dev database
npm run migration:down     # revert the latest migration on the dev database
```

There is no schema synchronization: `main.ts` applies pending migrations at boot in every mode, so after changing an entity run `migration:create`, review the generated file and restart. The scripts set `NODE_ENV=development` so the CLI talks to the dev database; `MIKRO_ORM_DB_NAME=<file>` points the CLI at another file. Commit the snapshot together with the migration.

## Build, serve and environment (easy to trip over)

- `npm run build -w frontend` writes to `backend/dist/dist`, which production `ServeStaticModule` serves. `nest build` has `deleteOutDir: true`, so rebuilding the backend deletes that bundle: build backend before frontend (the root `build` script does).
- In development the backend serves `frontend/dist` instead (`build:here`), and Vite on :5173 is used for live reload. The login form's server URL defaults to `window.location.origin`, so on the Vite server enter `http://localhost:9494` by hand (persisted in localStorage).
- `NODE_ENV` defaults to `production` when unset; only `start:dev` sets `development`. Development mode: uses `backend/config/reiverr.dev.sqlite` (prod: `reiverr.sqlite`; both gitignored), writes `backend/swagger-spec.json` and serves Swagger UI at `/openapi`, and `AuthMiddleware` attaches the user named `test` to any request that has no token.
- `.env` files are not loaded (no dotenv or `@nestjs/config`); export variables in the shell. `JWT_SECRET` signs the tokens (`secret` in development, random per boot when unset in production). Others: `ADMIN_USERNAME`/`ADMIN_PASSWORD` (`UsersService.createOrResetAdmin` at boot: created if missing, an admin's password set back to it when it differs, a non-admin of that name left alone), `TMDB_API_KEY` (has a built-in default), `TMDB_CACHE_TTL` (ms, default 3 days), `DOWNLOADS_DIR` (torrent download directory, default `backend/downloads`, the Docker images set `/data/downloads`; `TORRENT_STREAM_DOWNLOADS` is accepted as a fallback), `TORRENT_PORT` (the port the torrent client listens on for peers, TCP and uTP, validated at boot; unset, a random port), `TORRENT_DHT_PORT` (the UDP port of the DHT node, unset a random one; equal to `TORRENT_PORT` fails the boot, since uTP holds that UDP port and the client would stop), `TORRENT_UPNP` / `TORRENT_NAT_PMP` (`true` lets the client map its ports on the router; default `false`, any other value fails the boot), `TORRENT_WEBRTC` (default `true`; `false` skips WebSocket trackers and so WebRTC peers).
- Docker: the images use `node:24-alpine`; the build stage installs `python3 make g++` because npm compiles `better-sqlite3` when installing from the lockfile. `docker-compose.yml` runs the published image and `docker-compose.override.yml` (applied by default) builds it from the checkout, so `docker compose up --build` is a local production run. `docker-compose.dev.yml` is a separate development environment (`docker compose -f docker-compose.dev.yml up --build`): the `development` Dockerfile stage holds the dependencies, `backend/` and `frontend/` are bind-mounted for live reload (ports 9494 and 5173), and `--renew-anon-volumes` refreshes the containers' `node_modules` after dependency changes. CI runs `docker compose build` and pushes `ghcr.io/aleksilassila/reiverr` (`dev` tag on pushes to `dev`; version tag plus `latest` on `v*` tags). `build-android.yml` builds the Android app when a GitHub release is published (releases are made by hand), signed with the release key from the `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` secrets, and attaches `Reiverr.apk` to the release; it fails when the tag is not `v` + the root `package.json` version, from which the version code comes. A manual run keeps the APK as an artifact. `build-tizen.yml` attaches `Reiverr.wgt` the same way, without secrets or a tag check: it is signed with the Tizen SDK's generic developer certificate, which newer TVs reject, so users re-sign it with a Samsung certificate made for their TV. The container symlinks `/config` -> `backend/config`. The compose files mount `./data:/data` for the downloads (`/data/downloads`) and the library folders (`/data/tv`, `/data/movies`): both have to be on that one mount for imports to be hard links.

## Git workflow

`master` is the release branch; day-to-day work and pull requests target `dev` (see README). Feature work lives on `feat/*` branches off `dev`. Conventional commit messages (`feat:`, `fix:`, `refactor:`, ...) are the convention.

A pre-commit hook formats and lints the staged files (husky: `.husky/pre-commit`, installed by `npm install` through the root `prepare` script, so a checkout without it has no hook). It runs lint-staged, which takes the `lint-staged` block of the closest `package.json`: `eslint --fix` then `prettier --write` on the frontend's scripts and components, `eslint --fix` on the backend's TypeScript (its ESLint config runs Prettier as a rule), Prettier on everything else. The fixes go into the commit, unstaged changes are left as they are, and an ESLint error stops the commit; warnings do not. A commit whose only changes are undone by the formatting is refused as empty.

## Architecture

The architecture notes are in the `CLAUDE.md` of the code they describe. Claude Code loads one when it reads or edits a file under its folder, and a search from the shell does not load it: read the file of a module before changing it or planning a change to it, and keep it up to date in the same change.

- `backend/CLAUDE.md`: `main.ts`, auth, persistence, the request context, migrations, settings, metadata, user data, the module graph, jobs, events, server, upkeep, the server log
- `backend/src/requests/CLAUDE.md`: requests, release selection, fulfilment, storage
- `backend/src/downloads/CLAUDE.md`: downloads
- `backend/src/indexers/CLAUDE.md`: indexers, quality profiles
- `backend/src/library/CLAUDE.md`: library
- `frontend/CLAUDE.md`: Svelte 5, routing, d-pad navigation, sessions and API clients, the data layer, sources and quality profiles, the global background, old-browser rules, Android TV, the UI page, playback

## Glossary

The words the requests, downloads and local media code use, in the sense the code gives them.

- **Title**: a movie or a series, as TMDB knows it: `MediaType` (`movie`, `series`) plus `tmdbId`. The requests, the rules, the play states, the files and the jobs of a title are keyed by it; a row of an episode carries the type of its series with its season and episode, a movie's is at season 0, episode 0.
- **Pair**: a user and a title (`{ userId, mediaType, tmdbId }`). A rule is applied to its pair whole, since it looks at all the requests of its user for the title.
- **Request**: a row saying a user wants an episode (or a movie) on disk, made by the user or by download ahead. A row that exists is a wish for its file, to be downloaded as soon as its source gives a release or a file. `approved` is set at creation, as there is no approval; `Waiting for approval` is what the clients show of a request without it, which nothing creates any more. The row says nothing of how it is fulfilled: that is its **binding**.
- **Rule**: the row of a pair holding the limits, which count episodes from the **next episode** (see the title state). **Download ahead** is `keepNext`: the next episode and the ones after it, `keepNext` in all, get a request while they are unwatched and have a source. The rule of a series also holds its **upcoming quality profile**. The **keep settings** are `keepWatched` and `keepWatchedHours`: the requests before the `keepWatched` episodes that precede the next one are deleted, except those of episodes watched within `keepWatchedHours`, and except a **pinned** request (`request.pinned`, set by its user per episode). The pin only keeps the keep settings from deleting the request, which is still deleted when its user unrequests it or an admin deletes its file.
- **Rule effect**: what the rule does with a request of an episode that is not pinned (`RuleEffect`, from `getRuleEffects`): `requested`, download ahead makes it and makes it again when it is deleted; `deleted`, the keep settings delete it, also as it is made. The episodes the rule does nothing with have none.
- **Active**: a request that is approved and whose source is resolved: what the fulfilment acts on (`isActive` in `request-source.utils.ts`, the one definition: the reconcile of a binding, the status and the sweep go by it).
- **Quota**: `user.quota_bytes`, the most that what a user's requests hold and wait for may take; null is none. **Usage** is held bytes (the distinct files the user's requests hold, by their rows) plus pending bytes (`request_binding.pending_bytes`, the **expected size** of a download, stamped when it is started: the release size, divided by the season's episode count for a season torrent, and replaced by the file's size at the import). A request **fits** when the usage of the user's other requests plus what it is to get is within the quota, and a download only while no disk is at the **disk limit** (`maxDiskUsagePercent` of the library settings, measured with statfs). **Held back** is an active request that did not fit: its binding has only the error `over-quota` or `disk-full`, as of its last reconcile, and it is looked at again by the **sweep** (`requests.sweepRequests`, run at boot, at night, and whenever room may have been made or files were forgotten; it also has the bindings looked at whose request or file is gone, and tells the library again which files are held). Limits are soft: nothing is taken back for being over.
- **Source**: the release a user picked for a season or an episode, the file in the library they picked for an episode or a movie, or the quality profile they selected for either: a row of `request_source`, one per user, title, season and episode (`RequestSourceDto` for the clients). **Selecting** a release, a file or a quality profile writes the row (`selectRelease`, `selectFile`, `selectQualityProfile`), and `clearSelection` deletes it. A source is one release, whoever picks it: a season's is a season pack. An episode's own source wins over its season's. **Selected release**: the release as it was picked, kept on the torrent source row with its magnet link or `.torrent` (`ResolvedRelease` in `common/torrent-source.utils.ts`, `SelectedReleaseDto` for the clients). **Has a source**: a source row applies to the episode or the movie, its own or its season's (`findSourceInEffect`), resolved or not; download ahead goes by it. **Resolved**: the source gives a release or a file (`ResolvedSource`, the release with `forEpisode`, or the file), which a quality profile source does once its quality profile release has a release; the fulfilment goes by it.
- **Quality profile**: an admin's definition of which releases are accepted and which of them is preferred (`QualityProfileDto`, a setting of indexers). Never "profile". A **quality profile source** is a source row of kind `quality-profile`. The **verdict** is what a quality profile says of a release: accepted, or the reason it is rejected.
- **Target**: the season (episode 0), the episode or the movie (season and episode 0) that a source, a quality profile release or a release search is for, and that a file in the library is of, keyed as the source rows are (`Target` in `common/common.dto.ts`, with `targetOf` and `targetKey`; with the quality profile, `QualityProfileTarget` and `qualityProfileTargetOf`; with the user, `SelectionTarget`).
- **Quality profile release**: the server's row of what a quality profile selected for a target (`quality_profile_release`), shared by every user whose source is that quality profile for that target, with the release once there is one. A request **resolves through** the row of its source in effect. **Waiting**: a request whose quality profile source is not resolved; the row then says whether it was searched for (`searchedAt`) and until when a better release is waited for (`waitUntil`). **Rejecting** a release ("Try another release") has the quality profile select another, for everyone.
- **Upcoming episodes**: the episodes of a series that TMDB does not list yet. The **upcoming quality profile** of a pair (on its rule row) is stamped as the source of each when TMDB adds it, once, by the **marker**: the last episode the stamp has looked at.
- **Strict search**: a search of a series that keeps only the releases named after it (`Release.isNamedAfterTitle`). Manual searches, the lists a user selects a release from, are strict with `strictManualSearches`; automatic searches, those a quality profile selects from, with `strictAutomaticSearches`.
- **Feed**: the newest items of an indexer (a Torznab search without a query), watched while `watchFeed` is on. A **feed match** is an item that was not in the feed the last time and is a release of a target that waits; it causes the search for that target and supplies no release.
- **Release**: an indexer search result (`Release`, an in-memory object with a short-lived id); not to be confused with **releasing** a torrent, which is stopping it, deleting its data and forgetting its row when nothing refers to it.
- **Resolve**: turning a release into an info hash with a magnet link or a fetched `.torrent` (`IndexersService.resolveRelease`, which gives a `ResolvedRelease`), at selection only.
- **Torrent**: a row per torrent the server knows, keyed by info hash, created by the fulfilment from a selected release when a request needs it (`getOrCreateTorrent`). Its rows stay; its data goes when nothing is wanted and seeding is done.
- **Binding**: the fulfilment's row per request (`request_binding`, in the requests module): the **torrent item** the request waits for, or the file it has, and the error that keeps it from its file (`error`, the reason as `FulfilmentError`; `errorMessage`, the text to show). **Reconciling a binding** (`requests.reconcileBinding`) brings the binding in line with the request and its source. A request **holds** its file through its binding.
- **Held**: a file that a binding has. The library is told and keeps it as a stamp on the file's row (`media_file.unheld_since`: null while held, else since when not), by the fulfilment with every write that changes the file of a binding and for every file by the sweep. A new row is not held. What the cleanup deletes and the `cleanupAt` of a file go by the stamp, never by the bindings, which nothing outside the fulfilment reads to learn what is held.
- **Leaf**: a module below requests in the import graph (library, downloads, indexers, user-data, users): it imports nothing from requests or from another leaf, is called by requests directly, and tells requests what happened with a `requests.*` job.
- **Torrent item**: a claim on a torrent for one episode or movie (`torrent_item`, unique per torrent and torrent item), asked for and released by the fulfilment, matched to a file of the torrent by downloads (`fileIndex`), **complete** when the engine has the file (`completedAt`), **released** when its file was imported or the fulfilment lets it go (`releasedAt`). A torrent's data stays while a torrent item is wanted.
- **Wanted**: the torrent items of a torrent that are not released. A torrent is **needed** while a wanted torrent item waits for its file or for the file list.
- **Media file**: a row of the index of the library (`media_file`), one per file on disk, with the id the API serves it by. **Managed** means the server may delete it when no request holds it: imported from a torrent (it carries the `infoHash`) or marked so by an admin; the cleanup may delete it. An **external** (unmanaged) row was found on disk and is never deleted or counted.
- **Version**: a managed file of an episode named after its torrent (`... - <8 characters of the hash>.mkv`, the Jellyfin naming). Several torrents give several versions of one episode.
- **Import**: placing the complete file of a torrent item in the library (hard link, else copy), indexing it and giving it to every binding of the torrent item (`requests.importTorrentItem`, which the fulfilment runs: the library places and indexes, the fulfilment binds), then releasing the torrent item.
- **Scan**: bringing the rows of one title (`library.scanTitle`) or of a whole library folder (`library.scanFolder`) in line with the disk. **Forgetting** a file is deleting its row and enqueueing the sweep, which has the requests that had it reconciled, whose bindings then let go of it.
- **Not mounted**: a library folder that cannot be read, or is empty while files are indexed in it. Lookups, imports and deletions then fail with 503 instead of touching rows or the mount point.
- **Cleanup**: the nightly deletion of managed files that are not held (the cron queues a `library.cleanUpTitle` per title that has such files), on the days of the `cleanup` schedule of the library settings.
- **Reconcile**: reading rows and making the world match them. As jobs: `requests.reconcileBinding` for one request's binding, `requests.reconcileRequests` for the requests of a pair after a watched flag changed, `downloads.reconcileTorrent` for one torrent (matching, completions, imports, and starting, stopping or releasing it). `RequestsService.reconcileRequests` does it for the requests of a pair, in the caller's transaction: it makes and deletes the requests as the rule of the pair says (the rule effects), and enqueues the reconcile of the bindings of the requests it made or deleted.
- **Job keys**: the **dedupe** key merges an enqueue into a queued job of the same key; the **lock** key keeps jobs of the same key from running at once (`jobs/job-types.ts`). The dedupe key is the type and the payload; the lock key is the resource the job acts on, `request:<id>`, `pair:<userId>:<type>:<id>`, `torrent:<hash>` (shared by the reconcile and the import), `release:<quality profile>:<type>:<id>:<season>:<episode>` (the selection for a target), `quality-profile:<id>`, `title:<type>:<id>`, `folder:<path>` or `requests` (the sweep).
- **Runtime snapshot**: the live state of a torrent in the engine (`TorrentRuntime.snapshot`: ready, progress, error, files), as opposed to the release snapshot above. The library's status goes by rows alone; the live state reaches the client through the torrents route of a title.
- **Client event**: what the server tells the connected clients over `/api/me/events` so that they fetch again what changed without them (`requests`, to a user: their requests, rule or sources of a title, or how a request of theirs is fulfilled; `library`, to everyone: the files of a title, or whether they are held; `downloads`; `storage`), emitted where a change is written and sent when the request, job or run that wrote it is done. Not a module talking to a module.
- **Seeding**: a torrent that keeps running after nothing is wanted from it, until `seedRatio` is reached; a seeding torrent is not released even when unreferenced.
- **Play state**: progress and watched flag of a user per movie or episode (`watchedAt` set when it becomes watched). Changing the watched flag is what has the requests reconciled, by a job; progress is not.
- **Title state**: the row of a user and a title (`title_state`): whether it is on their list and since when, when they last played it, and the **next episode**, the first unwatched episode in watch order, whatever is watched after it and whenever (season 1 on, specials are outside it; the movie itself at season 0, episode 0 while unwatched; null when nothing is left), stamped with its air date. Watched 1, 2, 4 gives 3, and stays 3 until it is watched: an episode that was skipped, or not played to its end, has to be marked watched for the next episode to move on. The rules of the requests count from the same episode (`findNextEpisode`). **Unwatched** is a stamped episode that has aired, **watched** the rest; **available** is a file of the next episode, or, with nothing aired left, of anything of the title. The my list page filters by these. The stamp is the one next episode of the clients: the catalog's lists (the badge of my list and of the continue watching rows) and the series user data, whose episode carousel is entered at it.

## Code style and best practices

- To keep complexity of the codebase down, prefer implementations that fail early when applicable. Recovering is problematic when it introduces a new state that needs special handling elsewhere, thus adding complexity.
- Prefer systems and functions that can be understood locally, in isolation (local thinking). Avoid global shared state that promotes unpredictable, complex behavior.
- Follow the existing code style in the codebase. This should include comments, which are rare in the codebase and should only be included when the code itself cannot be made self describing or when functions get long and difficult to understand at a glance. When commenting data types, consider JSDOC @examples if the datatype benefits from it.

## Use accurate terms, don't abbreviate project vocabulary

- quality profile is not just "profile", instead "quality profile" or QualityProfile as in the code
- torrent item is not just "item", but "torrent item" or TorrentItem
- Longer variable names are ok if they increase readability.
- etc.

## When making edits

- If the code doesn't consume a property, variable or endpoint anymore, check if the upstream still has usages. If not, consider cleaning up the upstream to prevent accumulation of unused code.
