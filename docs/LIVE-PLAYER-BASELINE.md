# JOKSTREAM Live Player Lab — Baseline & Recovery Notes

Last verified baseline: 2026-12-01  
Repository: `abdellahjoka-dev/JOKSTREAM`  
Branch: `live-player-isolated-test`  
Isolated page: `https://jokstream-live-isolated-lab.onrender.com/?live-test=1`

## Safety boundaries

- This is an isolated lab only. Do not merge these changes into `main` without explicit approval.
- Never edit production `jokstream-api`, `jokflix`, or `jokstream-audio-relay` for this experiment.
- Do not change Home, Movies, or Series.
- Do not use a real-provider multi-viewer load test. Use synthetic/mock streams first, then a small approved test.

## Known-good playback baseline (before continuous telemetry patch)

- Baseline commit: `cbe82f59ba6f6dbb9481edd65488e7fbdf50dc9c`
- Confirmed Render deployment: `dep-dc7d51p7lnhs73b9i67g` (status: live at verification).
- Playback path tested: AAC relay, channel `USA NewsNation`, stream ID `1`.
- Engine: `mpegts.js`.
- Config at baseline: `enableWorker: true`, `enableStashBuffer: true`, `stashInitialSize: 384`, `liveBufferLatencyChasing: true`, `liveBufferLatencyMaxLatency: 24`, `liveBufferLatencyMinRemain: 6`.
- Important: 384 KB is mpegts.js's documented default stash size, not a special enlarged buffer.
- Observed single-viewer report: startup 5.9 s, playback ratio 98%, buffer-ahead snapshot 1.5 s, 4 rebuffer events, 5 s total buffering over 331 s, no fatal error, no stall. This is a useful reference, not proof of multi-viewer scalability.
- The previous telemetry field called `buffered` was removed because it represented a media timeline endpoint, not actual seconds of buffer. Use `bufferAhead` computed as buffered range end minus currentTime.

## Measurement-only patch

The next patch adds one-second samples of buffer-ahead and reports:
- Current, minimum, average, and maximum buffer-ahead.
- Number of samples below 2 seconds.
- Rebuffer count and buffering duration.
- Average, maximum, and most recent rebuffer recovery duration.

This patch must not alter player configuration, source URLs, AAC relay behavior, or playback mode. Compare tests at the same channel, mode, device, and approximate network conditions.

## Recovery / rollback

If the telemetry patch causes a regression:
1. Keep all work on `live-player-isolated-test`; do not touch `main`.
2. Revert the telemetry-only commit (the commit immediately after baseline `cbe82f5`) or redeploy baseline commit `cbe82f59ba6f6dbb9481edd65488e7fbdf50dc9c` to the isolated Render service.
3. Confirm Render reports the baseline commit as `live`.
4. Re-test USA NewsNation in AAC mode for 5–10 minutes before making another change.

The baseline settings above are the recovery starting point. Do not blindly increase stash or latency values; change one variable at a time and retain the test report for each run.

## Stage 1 — verified telemetry results (2026-12-01)

The telemetry build was verified live on Render:
- Deployment: `dep-dc7f6ct9el5s73db26ag`
- Commit: `0626486c2c386a4c20600b49b7d3f15b154e4167`
- Status: `live`

Two real single-viewer AAC sessions were reported from this exact build:

### USA NewsNation — stream ID 1
- Session: 333 s; startup: 4.9 s; playback ratio: 99%.
- Buffer ahead: current 17.3 s; min 1.8 s; average 16.1 s; max 22.3 s.
- Rebuffer events: 0; buffering time: 3 s (startup); stalls: 0; fatal errors: 0.
- Network API: 4g, estimated downlink 5.6 Mbps, RTT 150 ms, Data Saver off.
- One sample fell below 2 s, without a playback interruption.

### USA C-SPAN — stream ID 2
- Session: 150 s; startup: 6.9 s; playback ratio: 95%.
- Buffer ahead: current 20.1 s; min 5.1 s; average 19.2 s; max 23.3 s.
- Rebuffer events: 0; buffering time: 0 s; stalls: 0; fatal errors: 0.
- Network API: 4g, estimated downlink 5.6 Mbps, RTT 150 ms, Data Saver off.

### Stage 1 verdict
**PASS for the tested single-viewer playback and telemetry baseline.** Both channels played successfully with no rebuffering or stalls. These sessions do not prove weak-network performance or multi-viewer capacity. The 20-minute extended run and weak-network run remain optional further validation; no claim of large-scale capacity is made.

Preserve the Stage 1 player configuration unchanged as the rollback baseline:
`enableWorker: true`, `enableStashBuffer: true`, `stashInitialSize: 384`,
`liveBufferLatencyChasing: true`, `liveBufferLatencyMaxLatency: 24`,
`liveBufferLatencyMinRemain: 6`.

## Roadmap — staged, not all enabled

### Stage 1 — measurement and baseline (current)
- Playback diagnostics, connection/first-play/stability checks.
- Startup, playback ratio, buffer-ahead, rebuffer and network telemetry.
- Continuous buffer range statistics and recovery timing (this patch).

### Stage 2 — weak-network adaptation (in progress)
- **Stage 2A implemented in the isolated lab:** rolling 12-second buffer trend classification (GOOD / FAIR / WEAK / CRITICAL), with 2–3 consecutive-sample confirmation to reduce flapping; reports recent average buffer and a context-aware recommendation.
- Stage 2A is intentionally observation-only: it does not restart playback, alter the stream URL, increase request volume, or change the proven player configuration.
- **Stage 2B pending real weak-network validation:** introduce one bounded recovery action with a cooldown and explicit fallback, only after the new classifier has been observed on a weak connection.
- Only use adaptive quality when the upstream provides genuine multi-bitrate HLS variants. A fixed-bitrate TS stream cannot be quality-switched by the browser player alone.

### Stage 3 — resilience and recovery (not implemented)
- Bounded retry/reconnect policy, error classification, and safe player recovery.
- Avoid retry storms and avoid duplicate upstream requests.

### Stage 4 — caching and request efficiency (not implemented)
- Local metadata/catalog cache, request coalescing, and controlled prefetch where appropriate.
- Keep live media delivery semantics correct; do not cache an unbounded live TS response as if it were a static file.

### Stage 5 — scalable delivery (not implemented)
- CDN/distribution and origin-load architecture, observability, and capacity planning.
- A player-side change alone cannot guarantee thousands of concurrent viewers.

### Stage 6 — optional peer assistance and load validation (not implemented)
- P2P only as an opt-in/eligibility-based assist; direct worker/CDN fallback must always remain available.
- Synthetic multi-viewer/load tests first. No uncontrolled load against the real IPTV provider.

## Test protocol for the next run

1. Wait until the isolated Render deployment for the telemetry commit is confirmed `live`.
2. Open the isolated lab, select USA NewsNation, choose AAC audio mode.
3. Run for 10–15 minutes without switching channels.
4. Copy the report. Pay special attention to min/average/max buffer-ahead, low-buffer sample count, recovery average/max, play ratio, and fatal errors.
5. Compare against the baseline above. Do not change playback settings during this measurement run.
