# JOKSTREAM Cloudflare Engine — Phase 5 isolated catalogue sync

This branch is for the isolated Cloudflare Worker `jokstream-edge-catalog-test` only. Never deploy it to `jokstream-api`, `jokflix`, or a production route.

## Existing bindings (verified)
- `DB`: D1 `jokstream-edge-catalog`
- `CACHE`: KV `jokstream-edge-cache`
- `ARCHIVE`: R2 `jokstream-edge-catalog`

No duplicate storage resources are needed.

## Required Worker secrets
Set these only on `jokstream-edge-catalog-test` after confirming the dedicated Tuliprox output account:
- `TULIPROX_BASE_URL`: stable Tuliprox output base URL (origin only, no credentials).
- `TULIPROX_USERNAME`: dedicated output username.
- `TULIPROX_PASSWORD`: dedicated output password.
- `ENGINE_ADMIN_TOKEN`: a newly generated random token used only for the internal refresh endpoint.

Do not set original IPTV provider credentials here. They remain exclusively inside Tuliprox. Do not put credentials in Git, URL paths, browser code, logs, or diagnostics.

## Sync design

The importer uses the Xtream-compatible category endpoints first, then fetches each category separately using `category_id`. This avoids pulling the complete 76k+ mixed catalogue into one Worker invocation. The standard Xtream surface documents category-filtered `get_live_streams`, `get_vod_streams`, and `get_series` calls.

- `POST /internal/refresh?kind=live`
- `POST /internal/refresh?kind=movie`
- `POST /internal/refresh?kind=series`

Every call requires `Authorization: Bearer <ENGINE_ADMIN_TOKEN>` and processes one category. Repeat the same request while the response says `done: false`; stop when `done: true`. The current implementation is deliberately one category per request to bound memory and execution time. A D1 lease prevents concurrent sync batches for the same media type. Category/item writes are idempotent; stale rows are deleted only after a complete run.

For each completed category, a gzip JSON archive is written to R2 under `catalog/v1/<kind>/categories/`. D1 is the query source; R2 archives are recovery artifacts and are not yet wired to an automated restore procedure.

## Public API

- `GET /health`
- `GET /api/v1/{live|movie|series}/categories`
- `GET /api/v1/{live|movie|series}/items?page=1&limit=50&category=&q=`
- `GET /stream/{live|movie|series}/{id}.{ts|m3u8|mp4|mkv|avi}`

Catalogue API reads D1 after a media type has completed its first sync. Until then, it returns `503 catalogue_sync_pending`; it does not silently fetch the entire upstream catalogue as a fallback. Item pages are served from D1 with SQL pagination/search and cached in KV under run-versioned keys (so a new completed sync naturally invalidates old pages). Live stream bytes are always passed through and are never cached in KV or R2.

## Current scope and known boundaries

- This first sync supports category and top-level item catalogues for live, movies, and series.
- Series episode/season details (`get_series_info`) are not yet imported; that is a separate bounded detail-enrichment pass.
- No automatic cron trigger is configured on this Worker yet. First run and verification are manual, one category per authenticated request.
- R2 category archives are written, but restore/reconciliation from R2 has not yet been implemented.
- No production Worker, production API, public site, or player UI is modified by this branch.

## Validation gates before deployment

1. Confirm the dedicated Tuliprox output account and exact base URL.
2. Configure the four Worker secrets on the isolated Worker only.
3. Deploy this branch only to `jokstream-edge-catalog-test`.
4. Test `/health`, then sync one small live category and verify D1 rows and one R2 object.
5. Run the full live sync and compare category/item totals against Tuliprox.
6. Verify D1-backed pagination/search, then test movie and series catalogue sync.
7. Test a Range stream request and confirm no live bytes are written to R2.
8. Only after these pass, configure a scheduled continuation mechanism and proceed to multi-user load tests.

Keep-alive is not catalogue synchronization and must not be used as a substitute for the refresh pipeline.
