# JOKSTREAM Resilient Streaming Architecture
**Architecture baseline:** v1.0  
**Date:** 2026-12-05  
**Status:** Design specification — not deployed

This document is the implementation reference for the next JOKSTREAM infrastructure phases. It separates verified existing components from proposed components. It does not authorize production changes or a merge to `main`.

## 1. Non-negotiable boundaries

- The public website never connects to the original IPTV provider.
- Tuliprox remains the only component that authenticates to and imports from the original provider.
- Cloudflare is the public JOKSTREAM API, catalogue and streaming mediation layer.
- Never modify the production Worker `jokflix` as part of this programme.
- Never replace or modify production `jokstream-api` without explicit approval and a tested migration.
- Never change Home, Movies or Series UI while working on Live infrastructure unless separately approved.
- Keep all experiments isolated. No production secrets, provider credentials or credential-bearing URLs in GitHub, browser code, logs or reports.
- P2P is optional. The ordinary Worker → Tuliprox stream path must always remain available.
- No live-stream segment persistence in R2 by default. Store only permitted catalogue snapshots, backups and supporting assets.
- No merge to `main`, production deploy, DNS switch or production binding change without explicit approval.

## 2. Current verified baseline (historical test evidence)

- Tuliprox is deployed on Render and has successfully imported the provider catalogue.
- Cloudflare test Worker: `jokstream-edge-catalog-test`.
- Test resources: D1 `jokstream-edge-catalog`, KV `jokstream-edge-cache`, R2 `jokstream-edge-catalog`.
- The test Worker has a D1-backed live catalogue, category/item endpoints, a logo proxy and a live stream proxy.
- Player Lab previously demonstrated a successful live stream through the Cloudflare Worker.
- Player Lab demonstrated native Render `/usr/bin/ffmpeg` audio-to-AAC transcoding. This is not yet a production feature.
- Latest Player Lab source/Worker diagnostics were committed to its isolated branch, but the latest commit still required a Render deployment and real diagnostic report at the last verification.
- Some channels have returned HTTP 400 while others played. The UI's former “Tuliprox waking/rebuilding” label was found to classify some 400 errors incorrectly. The actual causes still require per-channel diagnostics.
- The test Worker’s adult-content filtering is live-catalogue focused; it does not prove complete VOD filtering or detection of unlabelled content.

Historical test success does not prove current availability. Re-run health and playback tests before each rollout decision.

## 3. Target service topology

### A. Public edge and website
Cloudflare DNS/Proxy, HTTPS, WAF and rate limits protect stable public hostnames. The website calls only public JOKSTREAM endpoints.

### B. Catalogue Engine Worker
Responsibilities:
- Read public catalogue data from D1.
- Use KV for hot pages, category lists, search results and short-lived coordination.
- Accept authenticated internal refresh requests.
- Track refresh generations and progress.
- Publish a new catalogue generation only after validation.
- Keep the previous good generation readable until the new generation is ready.
- Apply adult-content filtering before publication and at public read boundaries as defence in depth.
- Proxy permitted logos/resources without exposing Tuliprox credentials.

### C. Streaming Gateway Worker
Responsibilities:
- Validate route, content kind, identifier, method and allowed range headers.
- Resolve the corresponding Tuliprox output URL server-side.
- Stream the response body without buffering the full live stream.
- Preserve required content headers and range semantics.
- Return accurate upstream status; never relabel HTTP 400 as a wake-up or rebuild event.
- Add safe correlation/request IDs and sanitised diagnostic headers.
- Never cache live stream bytes by default.

The catalogue and streaming responsibilities may initially remain in one test Worker if operationally simpler. Split only when independent scaling, permissions or failure isolation justify it.

### D. Tuliprox
- Sole original-provider client.
- Maintains provider input and its private credentials.
- Publishes a stable JOKSTREAM output account.
- Refreshes its own source catalogue.
- Does not expose original provider credentials to Cloudflare or the website.

### E. Realtime & P2P coordination
A separate Worker handles session discovery and signalling. Durable Objects may coordinate room membership, peer metadata, piece availability summaries and WebSocket signalling. They must not relay video payloads.

### F. Optional media compatibility service
A separate Render/VPS service may run native FFmpeg for selected compatibility paths. It is not on the critical path for ordinary playback. It must have concurrency limits, timeouts, health checks and a direct-stream fallback.

## 4. Catalogue data model (D1 target)

Use explicit schema migrations. Suggested logical tables:

- `catalog_generations`: generation_id, kind, status, started_at, completed_at, source_version, item_count, category_count, filter_version, error_code.
- `catalog_categories`: kind, category_id, name, generation_id, sort_order, updated_at.
- `catalog_items`: kind, item_id, category_id, name, normalized_name, stream_type, icon_path, metadata_json, generation_id, updated_at.
- `catalog_sync_state`: kind, active_generation_id, published_generation_id, cursor, status, last_success_at, last_error_code.
- `catalog_refresh_locks`: kind, lease_owner, lease_expires_at.
- `catalog_audit_events`: event_id, kind, generation_id, event_type, occurred_at, safe_details_json.

Requirements:
- Unique keys include kind and item/category ID.
- Index public listing paths by kind, generation, category and normalized name.
- Use prepared statements and bounded pagination.
- Avoid storing original credential-bearing URLs.
- Store only safe relative logo paths or approved proxy paths.
- Keep metadata bounded; do not persist huge raw provider payloads.
- Publish by switching the active generation pointer after validation, not by exposing partially imported rows.

## 5. Proposed API contracts

All names below are proposed contracts; they are not claims that these routes already exist.

### Public catalogue
- `GET /api/v1/{kind}/categories`
- `GET /api/v1/{kind}/items?page=&limit=&category=&q=&generation=`
- `GET /api/v1/catalog/status`
- `GET /resource/{kind}/{id}/logo`

Kinds: live, movie, series. Enable each kind only after its schema, filtering and pagination are tested.

Responses should include:
- `ok`
- `generation`
- `page`, `limit`, `total`
- `items` or `categories`
- `stale` where applicable

### Internal catalogue operations
- `POST /internal/refresh?kind={kind}`
- `GET /internal/refresh/status?kind={kind}`

Require a server-side bearer token, rate limiting and audit events. Never expose these operations publicly without authentication.

### Streaming
- `GET|HEAD /stream/{kind}/{id}.{ext}`
- `GET /api/stream-diagnostic/{id}` only in isolated test environments and protected where it exposes internal diagnostics.

Do not expose upstream URLs, usernames, passwords, secret values or raw internal exception stacks.

## 6. Catalogue refresh workflow

1. Tuliprox completes its provider refresh.
2. A trusted refresh signal is sent to the Catalogue Engine. If no reliable completion hook exists, use a controlled scheduled check as fallback.
3. Acquire a lease to prevent overlapping refresh jobs.
4. Create a new generation in staging state.
5. Fetch categories and items in bounded batches.
6. Apply normalisation and adult filtering before insert.
7. Persist cursor/progress after each successful batch.
8. Validate counts, duplicate IDs, empty-category anomalies and sample records.
9. Write a compressed snapshot to R2 as a separate non-critical step.
10. Atomically publish the new generation pointer.
11. Invalidate or version KV keys.
12. Retain the previous generation for rollback and later cleanup.

A failed refresh must never erase the last good catalogue.

## 7. Intelligent P2P Mesh

### Objective
For viewers watching the same compatible live rendition, form small peer groups (initial target 4–5 participants). Peers exchange useful media pieces so the origin does not have to send every byte to every viewer.

### Transport and control plane
- WebRTC DataChannels carry peer-to-peer media pieces.
- STUN supports connectivity discovery.
- TURN is an optional relay fallback; it can incur bandwidth charges and must be budgeted.
- A separate signalling Worker and Durable Objects coordinate room membership and WebRTC offers/answers/ICE exchange.
- Coordination messages are small. Video data never passes through Durable Objects.

### Compatibility key
Peers may exchange pieces only when they match the same:
- channel and stream identity,
- rendition/codec/container,
- timeline or segment sequence,
- stream generation/epoch,
- piece format and integrity rules.

Never combine unrelated or differently timed streams.

### Piece format
Preferred first prototype: complete, independently usable HLS/DASH segments from a compatible source. Each piece has:
- stream/session key,
- rendition ID,
- sequence number,
- media time,
- byte length,
- content hash,
- expiry/deadline.

For continuous MPEG-TS, first implement a tested framing and reassembly layer that preserves byte order and decoder continuity. Do not split arbitrary byte ranges and assume they are independently decodable. Do not enable raw MPEG-TS P2P until this is proven.

### Scheduling algorithm
For each playback deadline:
1. Find peers advertising the required piece.
2. Exclude stale, overloaded, incompatible or blacklisted peers.
3. Score candidates using recent goodput, RTT, loss, completion rate, stability and upload allowance.
4. Prefer rare pieces while respecting playback deadlines.
5. Request from the best peer; optionally hedge to a second peer if the deadline risk is high.
6. Verify size and hash before accepting.
7. If the piece misses its deadline, fetch it from the Worker immediately.
8. Update peer scores based on verified delivery.

The scheduler must never wait for P2P if the playback buffer is at risk.

### Peer roles and fairness
- Strong peers may contribute more, but only within user and device limits.
- Weak peers may be receive-only.
- No device is required to upload.
- Limit active peer connections initially to 2–3 per device.
- Avoid uploading the same piece repeatedly unless redundancy is justified.
- Rotate piece assignments to prevent a single peer becoming a bottleneck.
- When a peer leaves, recalculate availability and assignments immediately.

### Privacy and abuse controls
- Use short-lived room tokens and opaque peer IDs.
- Do not expose provider URLs, provider IDs or credentials.
- Authenticate signalling and enforce room size limits.
- Validate piece hashes and cap message sizes.
- Apply per-peer rate and upload limits.
- Expire room state and piece availability quickly.
- Never trust peer-advertised metadata without verification.

### Activation policy
P2P is enabled only when enough compatible viewers exist and the expected benefit exceeds coordination overhead. Begin with 4–5 peers. If fewer peers are available, use ordinary origin delivery. If peers are unreliable, fall back to origin delivery.

### Success metrics
- P2P bytes received / total media bytes.
- Origin bytes avoided.
- Segment deadline miss rate.
- Rebuffering ratio versus origin-only control group.
- First-frame time.
- Peer failure and fallback rate.
- Upload consumed per participant.
- CPU, memory and battery impact where observable.

P2P is successful only if it reduces origin load without worsening playback or unfairly consuming participant data.

## 8. Smart Player

- Local IndexedDB cache for metadata and explicitly bounded media pieces.
- In-flight request coalescing.
- Conservative prefetch based on buffer health and available storage.
- Adaptive buffer targets.
- ABR only when multiple compatible renditions are available.
- Explicit state machine: connecting, buffering, playing, recovering, source-rejected, offline.
- Distinguish HTTP 400/401/403/404/416 from 502/503/504 and network failures.
- Do not label every invalid HTTP status as Tuliprox waking.
- Peer scoring, temporary blacklist and small peer pool.
- Debug telemetry must not expose secrets.

## 9. FFmpeg compatibility service

The Player Lab test established that native `/usr/bin/ffmpeg` can produce AAC audio from a tested source. Treat this as a proven isolated test, not a production deployment.

Production design:
- Separate service and bounded worker pool.
- Native FFmpeg binary, not the previously failing ffmpeg-static build.
- Strict process, CPU, memory and concurrency limits.
- Cancellation when viewers leave.
- Health and output validation.
- Direct-stream fallback when conversion is unnecessary or fails.
- Evaluate shared transcoded outputs only when licensing/provider terms and stream compatibility permit.

## 10. Realtime events

Use WebSockets for:
- live chat,
- channel/event notifications,
- viewer presence estimates,
- catalogue refresh notifications,
- P2P signalling and room coordination.

Keep chat and presence failure independent of playback. Reconnect with exponential backoff and jitter. Expire old chat messages according to the product policy.

## 11. Resilience and failover

- Keep last good catalogue generation.
- Retry transient errors with bounded exponential backoff and jitter.
- Do not retry permanent 4xx responses indefinitely.
- Use circuit breakers for repeatedly failing upstream routes.
- Use health checks before routing to an alternate origin.
- Preserve stable public hostnames.
- Use Cloudflare DNS/Proxy and controlled failover instead of Fast-Flux.
- A backup origin must be real, tested and independently provisioned before it is advertised as a fallback.
- Keep P2P, chat, transcoding and catalogue refresh off the critical playback path wherever possible.

## 12. Security baseline

- Secrets only in service secret stores.
- Server-to-server authentication for internal endpoints.
- Short-lived signed playback tokens where justified.
- Strict CORS allowlist for browser-facing endpoints; CORS is not authentication.
- HTTPS end-to-end.
- Validate path IDs, kinds, extensions, range headers and request sizes.
- Rate-limit expensive endpoints.
- Sanitise logs and diagnostics.
- Keep admin APIs private.
- Never use obfuscation as a substitute for access control.

## 13. Observability

Collect bounded, privacy-conscious metrics:
- catalogue generation, counts, duration and error code,
- cache hit/miss and D1 query latency,
- stream first-byte latency and upstream status,
- first-frame time, stalls, retries and dropped frames,
- P2P peer count, verified bytes, fallback bytes and deadline misses,
- FFmpeg queue depth, process count and failures,
- service health and recovery duration.

Use request IDs to correlate browser, Worker and upstream diagnostics without logging credential-bearing URLs.

## 14. Rollout plan and gates

### Phase 0 — Baseline and test integrity
- Confirm test services, branches, bindings and health.
- Deploy and test the latest Player Lab diagnostics.
- Resolve or classify HTTP 400 channel failures.
- Verify the existing stream path with representative channels.
**Gate:** reproducible playback and accurate diagnostics.

### Phase 1 — Catalogue durability
- Implement generation-based D1 publication.
- Verify KV invalidation/versioning.
- Add R2 snapshots outside the critical refresh path.
- Add reliable Tuliprox-refresh notification or a bounded fallback poll.
**Gate:** failed refresh leaves the previous catalogue intact.

### Phase 2 — Streaming resilience
- Improve upstream error classification.
- Add circuit breakers and safe retries.
- Validate range and content-type behaviour.
- Add a real backup origin only if available and tested.
**Gate:** faults are observable and do not break unrelated services.

### Phase 3 — Monitoring and Realtime
- Add internal health dashboard and metrics.
- Add WebSocket event service.
- Keep chat and presence independent of playback.
**Gate:** realtime outages do not interrupt streams.

### Phase 4 — P2P prototype
- Build a separate signalling Worker and room coordinator.
- Implement segment exchange for one compatible format.
- Start with 4–5 test devices on one channel.
- Compare P2P against an origin-only control.
- Test weak peers, peer departures, NAT failures and TURN fallback.
**Gate:** verified origin-byte reduction with no worse rebuffering or playback reliability.

### Phase 5 — Smart Player and compatibility
- Add bounded local cache, scheduler and recovery states.
- Integrate FFmpeg only through an isolated service.
**Gate:** device compatibility improves without destabilising ordinary playback.

### Phase 6 — Scale and production migration
- Load test 5, 10, 25 and 50 concurrent viewers.
- Measure Cloudflare quotas, origin bandwidth, CPU and TURN costs.
- Security review and rollback rehearsal.
- Obtain explicit approval before any production route switch.
**Gate:** documented performance, cost and rollback evidence.

## 15. Definition of done

A feature is not complete because code exists or a deployment is live. It is complete only when:
- build and static checks pass,
- service health is verified,
- representative real devices are tested,
- failure scenarios are exercised,
- resource and cost impact are measured,
- secrets and production boundaries are reviewed,
- rollback is demonstrated,
- user approves production activation.

**Final architectural principle:** stability first, efficiency second, scale third, intelligence fourth. Optional systems must never become mandatory dependencies for ordinary playback.


## 17. Phase 0 finding — D1 read-budget exhaustion (2026-12-05)

A live Player Lab log showed repeated `EDGE_CATALOG_FAILED: Cloudflare Engine HTTP 503` responses with the Worker error `catalogue_query_failed`.

A direct read-only D1 API check established:
- `SELECT 1 AS ok` succeeded and reported zero rows read.
- A table-list read against `sqlite_master` failed with D1 error 7500: the account had exceeded the D1 Free daily row-read limit.

This confirms a D1 daily row-read budget exhaustion at the time of the check. It does not indicate that Tuliprox is offline or that the catalogue data has been deleted.

### Required corrections before expanding the catalogue workload

1. Remove request-time full-catalogue `COUNT(*)` scans from the public items path.
2. Maintain precomputed counts by generation, media kind and category during catalogue sync; read these small summary rows instead of rescanning all streams for each page.
3. Prefer cursor/keyset pagination for large catalogues. Keep bounded offset pagination only where compatibility requires it.
4. Add and verify indexes for the actual filters and sort order used by public endpoints.
5. Cache category lists, page results and count summaries with generation-versioned keys; use a clear invalidation strategy after publication.
6. Add a read-budget safety margin and a low-cost storage health check. Do not run broad diagnostic scans when the account is near its daily limit.
7. Log the internal D1 error class and request ID while returning a safe public error. Do not collapse all D1 failures into an indistinguishable error in internal logs.
8. Add a load test that simulates catalogue browsing and records D1 rows_read per request and per session.

### Phase 0 gate update

Do not start P2P or increase catalogue polling until the public catalogue endpoints have been redesigned and tested against the D1 Free read budget. Keep the last good catalogue and Worker-to-Tuliprox stream route independent from catalogue query failures.
