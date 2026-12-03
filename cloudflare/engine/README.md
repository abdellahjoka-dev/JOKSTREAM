# JOKSTREAM Cloudflare Engine — isolated baseline

This source is for `jokstream-edge-catalog-test` only. Never deploy it to `jokstream-api`, `jokflix`, or a production route.

## Existing bindings
- `DB`: D1 `jokstream-edge-catalog`
- `CACHE`: KV `jokstream-edge-cache`
- `ARCHIVE`: R2 `jokstream-edge-catalog`

No duplicate storage resources are needed for the first integration test.

## Secrets and variables (set only after Tuliprox output is verified)
- `TULIPROX_BASE_URL`: stable Tuliprox output base URL.
- `TULIPROX_USERNAME` and `TULIPROX_PASSWORD`: dedicated output account, not original provider credentials.
- `ENGINE_ADMIN_TOKEN`: random admin token.
- `TULIPROX_HEALTH_URL`: cheap protected health URL for the ten-minute keep-alive.

Original provider credentials must never be placed in this Worker.

## Baseline endpoints
- `GET /health`
- `GET /api/v1/{live|movie|series}/categories`
- `GET /api/v1/{live|movie|series}/items?page=1&limit=50&category=&q=`
- `GET /stream/{live|movie|series}/{id}.{ts|m3u8|mp4|mkv|avi}`
- `POST /internal/refresh` is admin-protected and intentionally gated (501) until Tuliprox's exact pagination/import contract is verified.

The catalogue routes currently proxy and cache Tuliprox API responses in KV. They do NOT yet claim durable D1 catalogue population. The SQL migration is the normalized target schema. Do not mark the catalogue persistent until the importer and R2 snapshot/restore test pass.

## Keep-alive
The scheduled handler sends a small health request every ten minutes. It does not refresh the catalogue. It is best-effort: it prevents inactivity sleep only if delivered within Render's inactivity window; it does not prevent deploys, crashes, maintenance restarts, or loss of ephemeral files.

## Deployment gates
1. Deploy Tuliprox and verify health/output endpoints.
2. Set the Worker secrets and health URL.
3. Apply the SQL migration to the bound D1.
4. Deploy only to `jokstream-edge-catalog-test`.
5. Test health, categories, pagination, Range streaming, and secret redaction.
6. Implement and verify the D1/R2 importer before calling the catalogue durable.
7. Do not change production Workers or the public site without approval.
