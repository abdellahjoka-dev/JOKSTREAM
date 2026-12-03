# JOKSTREAM Cloudflare Engine — Implementation Blueprint

Status: design baseline only; no production resources or provider credentials changed.
Base: isolated branch `design/cloudflare-engine-plan`.
Last reviewed: 2026-12-03.

## 1. Goals and non-negotiable boundaries

- Tuliprox remains the only component that connects to the original Xtream provider.
- Cloudflare Worker is the public site's API, catalogue engine, cache coordinator, and stream gateway to Tuliprox.
- D1 stores normalized catalogue metadata and refresh state.
- KV stores short-lived hot API/cache entries and lightweight coordination hints only.
- R2 stores catalogue snapshots, import/export artifacts, artwork where permitted, and VOD media only where the account has explicit rights and the provider terms permit durable copying. Do not silently mirror the provider's movie/series library.
- The website never receives original provider credentials or direct provider URLs containing credentials.
- No changes to production `jokflix`, `jokstream-api`, `jokstream-audio-relay`, or the public `main` branch in this phase.
- Player Lab and all integration work remain isolated until validation passes.

## 2. Target topology

```
Original Xtream provider
       ^  (only Tuliprox makes upstream requests)
       |
Tuliprox on persistent host/storage
       | stable private Xtream/M3U output + stream relay
       v
Cloudflare Worker: JOKSTREAM Engine
  |-- D1: normalized catalogue, categories, items, episodes, sync runs
  |-- KV: hot catalogue pages, category counts, short locks, health cache
  |-- R2: versioned snapshots, artwork/cache objects, permitted media
  |
  +--> Public JOKSTREAM site / isolated Player Lab
```

The Worker talks only to Tuliprox's output endpoints. It must not know or store the original provider's URL, username, or password.

## 3. Resource inventory observed

Existing Cloudflare resources observed in the connected account:
- Worker: `iptv-provider-gateway` (currently points to the Render Gateway; not yet the agreed Tuliprox source).
- Worker: `jokstream-edge-catalog-test`.
- Worker: `jokstream-player-edge`.
- D1: `iptv-provider-catalog` (four tables were observed; zero rows in catalogue snapshots, refresh runs, and provider config at inspection time).
- D1: `jokstream-edge-catalog`.
- KV: `iptv-provider-cache`.
- KV: `jokstream-edge-cache`.
- R2: `iptv-provider-assets`.
- R2: `jokstream-edge-catalog`.

Do not create duplicate resources. First inspect bindings and migration files for the chosen isolated Worker, then select one canonical set. The current Worker binding to Render Gateway must be changed only in the isolated test Worker after Tuliprox health and output endpoints are verified.

## 4. Tuliprox deployment and configuration

The last observed Render Tuliprox service was in Setup mode: missing `config.yml` and `source.yml`, with a listener port mismatch (service expected 10000 while Tuliprox logged 8901). It is not currently a validated production source.

Required before integration:
1. Use a host with persistent disk/volume; Render Free ephemeral storage is not acceptable for the large playlist or stable configuration.
2. Keep `config.yml`, `source.yml`, state, cache, and backups on persistent storage.
3. Set the actual externally exposed port consistently with the process listener and platform configuration.
4. Configure one Xtream input with original credentials only in Tuliprox's protected configuration/UI.
5. Configure a stable Xtream output target; keep target name and output paths stable across credential rotations.
6. Confirm health, then test category and stream listing, and one representative TS/HLS stream.
7. Do not enable global shared-stream fan-out or segment caching until memory and concurrency are measured. Keep resource limits conservative.

Provider credential rotation:
- User updates the provider input in Tuliprox only.
- Preserve input/target identity.
- Trigger a controlled refresh.
- Validate a small sample before making the refreshed catalogue active.
- Cloudflare sees only the stable Tuliprox output.

## 5. Cloudflare Worker responsibilities

### Public API
- `GET /api/v1/health`
- `GET /api/v1/live/categories`
- `GET /api/v1/live/streams?page=&limit=&category=&q=`
- `GET /api/v1/movies/categories`
- `GET /api/v1/movies`
- `GET /api/v1/series/categories`
- `GET /api/v1/series`
- `GET /api/v1/series/:id` (seasons/episodes)
- `GET /api/v1/assets/:key` (only public/authorized R2 objects)
- `GET /stream/live/:id.(ts|m3u8)`
- `GET /stream/vod/:id.(mp4|mkv|other-verified-ext)`
- `GET /stream/segment?path=...` (strictly validated relative path)

Use the existing site's current endpoint contract during migration; do not rename live production paths until a compatibility adapter is tested.

### Stream proxy requirements
- Stream request/response bodies must be piped; never buffer whole video files in Worker memory.
- Preserve safe headers: Content-Type, Content-Length where valid, Accept-Ranges, Content-Range, Cache-Control as appropriate.
- Forward Range requests for VOD where supported.
- Rewrite HLS playlist segment/key URIs to Worker-relative routes; validate every rewritten path against the Tuliprox base path.
- Do not cache live TS/HLS segments by default. Cache only safe playlist metadata briefly if tested; never cache personalized/authenticated responses publicly.
- Apply request timeouts and bounded retries only before response body begins. Do not restart a stream body invisibly after bytes have been sent.
- Return clear 502/503 errors with request IDs, not HTML error pages.
- Do not expose Tuliprox origin credentials or internal hostnames in response bodies.

### Security
- Store Tuliprox output credentials and origin URL as Worker secrets, not plain vars or source files.
- Protect admin/refresh endpoints with a separate random secret and rate limits.
- Validate numeric IDs, extension allowlists, and relative playlist paths. Reject traversal, protocol-relative URLs, CRLF, and arbitrary external hosts.
- Restrict CORS to intended site and test origins.
- Use Turnstile/rate limiting if public endpoints attract abuse; never use a public admin route.
- Structured logs must redact authorization headers, tokens, provider URLs, and credentials.

## 6. Data model (D1)

Use migrations, foreign keys, indexes, and stable provider IDs. Suggested normalized tables:

- `catalog_sources`: source key (Tuliprox target name), last successful sync, active snapshot ID, status.
- `sync_runs`: run ID, started/finished timestamps, status, counts, cursor/page, error code/message (redacted).
- `catalog_snapshots`: snapshot ID, kind, object key in R2, checksum, item count, created_at, active flag.
- `categories`: kind (live/movie/series), provider category ID, name, normalized name, sort order.
- `items`: kind, provider item ID, category ID, title, normalized title, plot, year, poster key/URL, backdrop key/URL, rating, container extension, updated_at.
- `series_seasons`: series ID, season number, metadata.
- `episodes`: provider episode ID, series ID, season number, episode number, title, artwork key, container extension, updated_at.
- `item_search`: FTS5 virtual table or indexed normalized columns, only if supported by the deployed D1 SQLite version.
- `catalog_state`: schema version, active snapshot, refresh lease, last provider ETag/modified marker if available.

Do not store raw provider playlist URLs or credentials in these tables. Store opaque IDs and sanitized relative stream identifiers only.

## 7. KV and R2 layout

### KV
- `catalog:v1:{kind}:categories`
- `catalog:v1:{kind}:page:{page}:{limit}:{filterHash}`
- `catalog:v1:item:{kind}:{id}`
- `health:tuliprox`
- `refresh:lease` (best-effort coordination only; D1 transaction/state remains authoritative)

Use TTLs appropriate to data volatility. KV is an acceleration layer, not the source of truth. Purge or version keys when a new snapshot becomes active.

### R2
- `snapshots/{yyyy-mm-dd}/{runId}/{kind}.jsonl.gz`
- `artwork/{providerKey}/{itemId}/{variant}.{ext}`
- `exports/{runId}/manifest.json`
- `permitted-media/{providerKey}/{itemId}/...` only after explicit rights and storage policy are confirmed.

Write new snapshots under a new run ID, verify checksums/counts, then atomically switch the active snapshot pointer in D1. Never overwrite the active snapshot while an import is incomplete. Keep a small number of previous successful snapshots for rollback.

## 8. Background refresh workflow

Use a Cloudflare Cron Trigger on the isolated Worker, initially daily (24h) and manually triggerable by an authenticated admin endpoint.

1. Acquire a bounded refresh lease; avoid overlapping runs.
2. Fetch provider categories and paginated catalog from Tuliprox, not from the original provider.
3. Use small pages and conservative concurrency. Respect Tuliprox limits; do not fetch all pages simultaneously.
4. Normalize and classify entries using provider metadata. The inspected playlist is mixed: 1,125,979 EXTINF rows, 221 group-title values, including 507,956 Series-like, 54,106 Movie-like, and 549,505 mixed Server groups. These are historical hints, not trusted classification rules.
5. Never classify solely by `.ts`; it can also occur in VOD.
6. Preserve unknown entries for review rather than fabricating seasons/episodes.
7. Write a compressed R2 snapshot and upsert D1 records in batches.
8. Verify counts, checksum, and sample records.
9. Switch active snapshot only after validation; invalidate/version KV keys.
10. Record the run result and retain previous active data if the refresh fails.

If Tuliprox cannot expose a stable paginated Xtream API, prefer its M3U output as a streamed import to a background process or staged object; do not read a 261 MiB playlist fully into Worker memory. Workers should process bounded chunks and use Queues/Workflows only if actual execution duration/scale requires them.

## 9. Player resilience — resume Phase 4 after catalog works

Keep existing Player Lab UI and its diagnostic report unchanged. Implement and test in this order:

1. Baseline: direct Worker-to-Tuliprox stream proxy; no P2P, no aggressive prefetch.
2. Transport detection: HLS vs MPEG-TS; native HLS on Safari/iOS, hls.js on supported MSE browsers, mpegts.js only where supported.
3. Recovery state machine: CONNECTING, PLAYING, BUFFERING, RETRYING, DEGRADED, FAILED; cap retries and use exponential backoff with jitter.
4. Buffer tuning: conservative startup buffer, bounded forward buffer, no unbounded memory growth; adapt only after measurements.
5. Network-aware retry: distinguish offline, timeout, 4xx, 5xx, decode errors, and provider-origin failure.
6. Audio compatibility: probe representative streams; Safari requires a supported audio codec/profile. Tuliprox does not transcode audio. Test a separate AAC output path only if measurements prove necessary.
7. Optional P2P: disabled by default; only for strong connections and multiple viewers, with 2–4 peer cap, peer scoring/blacklist, short failover, and immediate Worker fallback. P2P must never block ordinary playback.
8. Diagnostics: preserve Copy All Report; add request IDs and sanitized error codes; metrics are debug-only and must not expose source URLs or tokens.

## 10. Validation gates

Do not claim a phase passed until evidence exists.

- Gate A — Tuliprox: service healthy after restart; persistent config survives restart; categories and counts visible; no port mismatch.
- Gate B — upstream: one live channel plays through Tuliprox; one movie and one episode resolve if available; credentials stay inside Tuliprox.
- Gate C — Worker integration: health 200; categories/streams 200 with correct pagination; no upstream provider requests from the Worker; no leaked secrets.
- Gate D — persistence: D1 rows populated; R2 snapshot uploaded and checksum verified; KV hits observed; failed refresh preserves prior snapshot.
- Gate E — Player Lab: catalog fully paginates/searches; TS and HLS representative tests; Range behavior; HLS segments rewritten; mobile Safari path checked where available.
- Gate F — resilience: throttled/unstable network tests; bounded retries; recovery after transient 502/timeout; no memory leak; fallback always works with P2P disabled.
- Gate G — production: only after explicit user approval, open PR/review, and separate production deployment plan.

## 11. Current next actions

1. Repair or replace the isolated Tuliprox deployment with persistent storage and a correct listening port.
2. Provide a secure Tuliprox setup URL/UI for the user to enter the rotating provider details; do not ask for credentials in chat.
3. Verify Tuliprox output before wiring Worker secrets.
4. Update only the isolated Worker binding from Render Gateway to Tuliprox.
5. Apply D1 migrations, validate R2 object writes and KV caching, then connect Player Lab.
6. Resume Phase 4 player work only after end-to-end playback is green.

## 12. Explicit non-goals

- No changes to public `main`, production `jokflix`, production `jokstream-api`, or audio relay.
- No user accounts, profiles, subscription billing, or login features for JOKSTREAM viewers.
- No direct provider access from the website or Cloudflare Worker.
- No full-library video mirroring to R2 without confirmed rights, storage budget, and explicit policy.
- No P2P requirement for playback.


## 13. Re-verified test infrastructure (2026-12-03)

Read-only inspection after the initial blueprint confirmed:

- Isolated Worker `jokstream-edge-catalog-test` exists and is bound to:
  - D1 database `jokstream-edge-catalog` (database ID `94c4c73d-1b3e-4fa2-ae71-d3407c757781`).
  - KV namespace `jokstream-edge-cache` (namespace ID `48b3731d9a9d4518a6a3d9a058b78aac`).
  - R2 bucket `jokstream-edge-catalog`.
- Its current code is only a health/schema bootstrap and catalog status endpoint. It does **not** yet connect to Tuliprox, import catalogue records, proxy streams, or run a refresh workflow.
- No Tuliprox upstream credentials are configured on this test Worker.
- The Render Tuliprox test service currently inspected is on the Free plan and has no persistent disk attached. It is not suitable for the final large catalogue/configuration state.
- The separate Render image service is also Free and ephemeral. Do not enter the provider credentials there or rely on it for durable storage.
- The prepared Tuliprox deployment branch is `abdellahjoka-dev/iptv-tuliprox-test:jokstream-tuliprox-engine`; it pins Tuliprox `3.3.216`, keeps provider inputs empty, generates stable local JWT/rewrite secrets on first boot, and uses a persistent `/var/data` home.

### Updated readiness gate

The user should **not** enter provider details yet. First provision a persistent Tuliprox host and a protected HTTPS hostname, then verify the setup wizard/admin access. Next implement and test the isolated Worker integration against that stable Tuliprox output. Only then should the user enter the rotating original-provider credentials in Tuliprox's Source Editor.


## 14. Implemented isolated baseline (2026-12-03)

Branch: `implementation/cloudflare-engine-test`.

- Added `cloudflare/engine/worker.js` with health, KV-cached Xtream categories/items compatibility routes, bounded page slicing, and a streaming response proxy that forwards Range headers and pipes the body.
- Added D1 migration `cloudflare/engine/migrations/0001_catalog.sql` for categories, items, sync runs, and state.
- Applied that migration to the existing isolated D1 database `jokstream-edge-catalog`; verified all four tables exist. No catalogue rows have been imported.
- Deployed the baseline source to the existing isolated Worker `jokstream-edge-catalog-test` using its existing D1/KV/R2 bindings. No upstream secrets are configured. It is not yet a working provider integration.
- The Worker source includes a ten-minute scheduled health-ping handler, but no cron trigger or health URL is configured yet. Configure only after the new Tuliprox service has a verified URL.
- The catalogue endpoints currently fetch Xtream API arrays and cache them in KV. They do not yet persist catalogue data to D1 or create R2 snapshots. The authenticated refresh endpoint deliberately returns 501 until the exact Tuliprox response shape, pagination behavior, and payload limits are verified.
- The stream proxy baseline pipes bodies and forwards Range headers, but HLS playlist URI rewriting, series episode-info resolution, durable import, R2 backup/restore, and full validation remain outstanding.

### Corrected Tuliprox deployment model

The user confirmed that Tuliprox is only the upstream-facing gateway and Cloudflare owns durable site data. Therefore the Tuliprox Render blueprint was revised to Free/no disk, with local embedded storage treated as reconstructible runtime working state under `/tmp/tuliprox`. Credential-free config templates are restored from Git and provider/output credentials are injected through Render environment variables. This avoids paying for a persistent disk, but it does not make Tuliprox itself stateless: it still needs its embedded local B+Tree data while running and must rebuild it after a restart.

The revised Render Blueprint plan succeeded for a Free service with no persistent disk. It has not been approved/applied, and no service URL exists yet. The user must enter the three original-provider values directly in Render's secure Environment UI; do not request them in chat or commit them to GitHub.
