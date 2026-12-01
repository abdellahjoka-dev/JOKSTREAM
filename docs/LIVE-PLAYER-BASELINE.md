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

## Stage 2 investigation — Early EOF and relay recovery patch (2026-12-01)

A later USA NewsNation AAC session exposed a real interruption:
- Session: 687 s; startup 6.8 s; playback ratio 67%.
- Buffer ahead: current/min 0.0 s; average 10.5 s; max 22.0 s; 222 samples below 2 s.
- Buffering time 224 s; browser reported 3 waiting/buffering events and no long-stall event.
- Fatal player error: `NetworkError / UnrecoverableEarlyEof / Fetch stream meet Early-EOF`.
- Network API estimate: 4g, 1.65 Mbps, RTT 50 ms.
- The Render AAC test relay logged FFmpeg closing with exit code 255 after 248,403,836 output bytes at 17:03:44 UTC. The earlier request had received HTTP 200 / video/mp2t. Existing relay logs did not capture the FFmpeg exit signal or clearly distinguish upstream EOF from a pipeline error, so the exact underlying trigger is not yet proven.

Two isolated-branch patches were then committed:
- `a431972355ae258ed38b3380876335deb8356495`: relay now records upstream completion/error, FFmpeg exit code and signal, output byte counts, and attempts up to six bounded upstream/FFmpeg reconnects while keeping the downstream response open. Retry delay increases to a maximum of five seconds. The existing three-stream test concurrency limit remains.
- `c41a8e630d86ed1a0685f0d1677ff6e8633bad6f`: diagnostics now count a rebuffer episode when a post-startup buffering transition begins, even if playback never recovers; recovery timing remains recorded only when playback resumes. This prevents a fatal EOF during buffering from being reported as zero rebuffer events.
- `1c3eb6196422c3baf58182ec70ed3b23967be970`: each relay attempt now captures its own abort controller so an asynchronous pipeline error cannot accidentally inspect a cleared controller from a later attempt.

**These patches are not yet considered verified.** Confirm the isolated Render deployment is live, then repeat one 10–15 minute single-viewer session and inspect relay logs. A reconnect is a bounded recovery attempt, not a guarantee of seamless playback; the stream may briefly pause while the relay reopens the live source. No production service has been changed.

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

### Stage 3 — resilience and recovery (isolated relay patch under validation)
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


## Latest user-observed session — normal connection, page closed after playback (2026-12-01)

The user clarified that the relay's FFmpeg close at the end of the latest session occurred after they closed the lab page while playback was still running. Therefore this close is an expected client disconnect, not evidence of a relay failure or failed reconnect.

Latest reported USA NewsNation AAC session:
- Duration: 398 s; startup 6.8 s; playback ratio 97%.
- Playback was active when the user closed the page.
- Three brief rebuffer episodes were recorded; average recovery 0.2 s, maximum 0.4 s, latest 0.3 s.
- Buffer ahead: current 7.4 s; min 0.2 s; average 10.5 s; max 22.5 s.
- Buffering time 10 s; playing time 386 s; stalls 0; no fatal player error.
- Browser network estimate: 4g, downlink 1.5 Mbps, RTT 150 ms.
- The user reports that after the earlier AAC issue was fixed, further runs lasted roughly 9 minutes and another roughly 5 minutes, with only very brief interruptions that recovered so quickly they were barely noticeable. These are user-reported approximate durations.
- Interpretation: promising normal-connection single-viewer playback with rapid recovery. This is not a weak-network validation and does not prove multi-viewer capacity.

## Next controlled test — normal connection baseline

Before deliberately seeking a weak-signal location, perform one more normal-connection run:
1. Open the isolated lab and select USA NewsNation in AAC mode.
2. Keep the page open and leave the same channel playing for 10–15 minutes; do not switch channels.
3. At the end, press **Copy all report** while the player is still running, then send the copied report.
4. Closing the page after copying is expected; it must not be interpreted as a playback failure.
5. If the automatic assessment is GOOD and the report has no fatal errors or long stalls, then proceed to a separate weak-network test at a location with weaker signal. Do not change player settings between these two tests.

The diagnostic UI now displays an automatic session assessment and copies the assessment, telemetry, network-intelligence classification, health checks, event timeline, browser, and session timestamp in one report. The assessment is a heuristic summary, not proof of provider or multi-viewer reliability.


## Normal-connection baseline — automatic assessment GOOD (2026-12-01)

A fresh 702-second single-viewer run was reported from the isolated lab, USA NewsNation (stream ID 1), AAC mode:

- Automatic assessment: **GOOD — Good playback · rapid recovery**.
- Session: 702 s (11 min 42 s); startup 5.2 s; playback ratio 99%.
- Player state at report: PLAYING; H.264 video (`avc1.64002a`) and AAC audio (`mp4a.40.2`); no fatal error.
- Buffer ahead: current 9.2 s; min 3.7 s; average 10.4 s; max 22.7 s.
- Rebuffering: 1 episode; buffering time 1 s; recovery average/max/last 0.8 s.
- Low-buffer samples (<2 s): 0; stalls: 0.
- Network API estimate: 4g, downlink 1.45 Mbps, RTT 100 ms; Data Saver off.
- Network intelligence: GOOD; rolling average buffer 8.3 s; no playback intervention recommended.
- Load test not run; one viewer only.

**Verdict: PASS for this normal-connection single-viewer baseline.** The player maintained 99% playback over 11m42s with one brief buffering event and 0.8 s recovery, healthy minimum buffer (3.7 s), no low-buffer samples, no stalls, and no fatal error. The automatic GOOD assessment agrees with the measured telemetry. The browser's downlink estimate is not a measured stream bitrate and should not be treated as proof of a 1.45 Mbps throughput ceiling.

### Next step — weak-network validation

Proceed to a separate test in a location with weaker mobile signal / less reliable reception. Keep the same device, channel (USA NewsNation), AAC mode, player settings, and 10–15 minute test duration where practical. Do not manually throttle the connection or change player settings during the run. Copy the full report while playback is still running, then send it for comparison. This will test weak-network behavior; it will not by itself establish multi-viewer scalability.


## Stage 3A — bounded client-side Smart Recovery (implementation added; deployment/test pending)

Initial implementation: `3a9e0eccc0758866939ac15401bf7cfd0d2093e1`  
Offline/duplicate-retry hardening: `2461fa074b2048f02611be6727d44e9820dfff4f`  
Documentation commit: `e9cd69c5206582c456aa836cc9df37a387f23efc`  
File: `src/LiveDiagnostic.jsx`

The isolated MPEG-TS/AAC player now has a client-side recovery controller in addition to the relay's bounded upstream reconnects:

- Watches fatal network/early-EOF errors and unexpected live-stream completion.
- Recreates the mpegts.js player instance while preserving the original tested configuration:
  `enableWorker: true`, `enableStashBuffer: true`, `stashInitialSize: 384`, `liveBufferLatencyChasing: true`, `liveBufferLatencyMaxLatency: 24`, `liveBufferLatencyMinRemain: 6`.
- Uses bounded exponential delays (1, 2, 4, 8, then 12 seconds) and a maximum of five consecutive client reconnect attempts.
- Pauses retries while the browser is offline and resumes with an immediate attempt after the browser reports the network online.
- Uses a 20-second watchdog for each retry attempt. A successful `playing` event records recovery; 20 seconds of stable playback clears the consecutive-attempt counter.
- Exposes recovery state, total attempts, successful recoveries, failed attempts, and last reason in the diagnostic panel and the copied JSON report.
- The copied report explicitly identifies its scope as the current browser/device only. The `loadTest` field no longer falsely assumes a single viewer; concurrent viewer count is not server-measured in this build.
- Latest report-scope clarification commit: `62202e3c51914cd54eede31317ed47bca3c1fc25`.
- Does not change the live source URL, transcode settings, AAC relay settings, or production services.

Important limitations:
- This is a bounded recovery mechanism, not a promise of uninterrupted playback. Each client retry creates a new request to the isolated AAC relay; repeated failures still consume relay/provider requests.
- After five consecutive failures, the player stops automatic retries and asks for a manual Retry channel action. This prevents a retry storm.
- The current copied report is device-local. In a two-viewer test, each phone must copy and share its own report; this build does not silently upload a friend's browser/network telemetry to the owner's phone.
- The isolated AAC relay allows up to three concurrent streams. A two-person test uses two of those slots when both watch AAC simultaneously. Do not add more viewers or run repeated long tests until the first pair test is reviewed.

### Two-viewer validation protocol

1. Confirm both isolated Render services have deployed the same latest branch commit and are Live.
2. Owner and friend open the same isolated lab URL on separate devices and select USA NewsNation, AAC mode.
3. Start both streams within about one minute of each other and keep both pages open for 10–15 minutes on the normal network first.
4. Each device copies its own full report before closing the page. The owner collects both reports; label which one belongs to owner and friend.
5. Compare playback ratio, buffer minimum/average, rebuffer count, recovery attempts/successes/failures, startup time, and any relay 503/limit events.
6. Only after the normal two-viewer run is clean, repeat in weak signal conditions. Do not deliberately disconnect Wi-Fi during this first shared run.

**Verification status:** code committed to the isolated branch; Render deployment/build and runtime recovery behavior still require confirmation. No changes to `main`, production Workers, `jokflix`, `jokstream-api`, or production AAC relay.

## Stage 3A — Smart Recovery validation across Spain and Morocco (2026-12-01)

Two separate device-local reports were supplied for the same beIN Sports 1 FHD channel (stream ID 13054), AAC relay mode, H.265/HEVC video and AAC audio. The user clarified that one viewer was in Spain and the other in Morocco.

### Spain session — 647 seconds
- Report timestamp: 2026-12-01T21:14:30.258Z.
- Assessment: GOOD; playback ratio 100%; startup 3.2 s.
- Buffer ahead: current 15.9 s; min 5.0 s; average 15.3 s; max 19.0 s.
- Rebuffering: 0; buffering time 2 s (startup); stalls 0; fatal errors 0.
- Recovery attempts/successes/failures: 0 / 0 / 0.
- Browser network estimate: 4g, downlink 1.55 Mbps, RTT 150 ms.

### Morocco session — 583 seconds
- Report timestamp: 2026-12-01T20:53:19.467Z.
- Assessment: CHECK; playback ratio 67%; startup 98.9 s.
- Buffer ahead: current 6.7 s; min 0.1 s; average 11.0 s; max 33.2 s.
- Rebuffering: 21; buffering time 110 s; stalls 0.
- Fatal transport error: `NetworkError / UnrecoverableEarlyEof / Fetch stream meet Early-EOF`.
- Smart Recovery: 1 attempt, 1 success, 0 failures; playback resumed after the reconnect, but short buffering events continued.
- Browser network estimate: 4g, downlink 1.75 Mbps, RTT 200 ms.

### Interpretation and test validity
- Smart Recovery completed one successful reconnect after an Early-EOF error on the Morocco session. This validates the basic recovery path for one observed failure, not uninterrupted playback.
- The Spain session demonstrates stable playback of the same HEVC/AAC channel on a separate network/device.
- The report timestamps differ by about 21 minutes, so these two reports are **not evidence of simultaneous two-viewer load**. Treat them as separate geographic/device observations, not a concurrency test.
- The difference is consistent with a network-path, device, or decoding compatibility issue, but these reports alone cannot distinguish those causes. Browser-reported downlink is an estimate, not a sustained throughput measurement.
- The network-intelligence panel reported GOOD at the end of the Morocco session despite 21 rebuffer events and 97 low-buffer samples. This reveals a diagnostics gap: the rolling short-window label can look healthy after a bad earlier period. Do not use that label alone to assess the whole session.

**Stage 3A verdict: PARTIAL PASS.** The bounded fatal-error recovery path succeeded once. The weak-network experience remains degraded and needs a separate resilience improvement and validation. No production service was changed.

## Stage 3B — weak-network resilience (first diagnostic slice committed; deployment pending)

Code commits on the isolated branch:
- `698d9c23f0df00060231ce8919b7d2f0bc9c6823`: session-aware network assessment. The displayed GOOD/FAIR/WEAK/CRITICAL level now considers the session's accumulated playback ratio, rebuffer count, and low-buffer sample ratio in addition to the rolling 12-second buffer trend. Session classification waits for at least 60 buffer samples to avoid startup noise.
- `367dd754500fc7c7b895b3f0684b6d9e1ed2c818`: require enough samples before applying session-level classification.
- `7c15f8707b5503eca8498de99bdba9ec8cbe2a90`: count each successful `playing` transition in the health report. Earlier reports showed `playingCount: 0` despite multiple PLAYING events; this counter was not being incremented.

This first slice is diagnostic-only:
- It does not restart playback on short `waiting` events.
- It does not change the mpegts.js configuration, stream URL, relay, or upstream request behavior.
- It is intended to prevent a healthy final 12-second buffer window from hiding a poor session history, as happened in the Morocco beIN report (67% play ratio and 21 rebuffer episodes, while the final rolling classifier said GOOD).

**Verification status:** commits are on `live-player-isolated-test`, but the Render deployment list still shows the previous live commit `84d04efb03ce5986bc1600a8f12e23e357d9408e`. The new code has not yet been build-verified or tested in the browser. Do not use the updated classifier for a test until the latest branch commit is live on the isolated Render service.

Next, after deployment/build verification:
1. Repeat the same channel on the Morocco device for 10–15 minutes and inspect whether the session-level classification agrees with playback ratio and rebuffer count.
2. Only after that, design a conservative cooldown-protected intervention for sustained starvation or fatal transport errors. Keep the five-attempt ceiling and online/offline pause.
3. Preserve the known-good mpegts.js configuration until a one-variable experiment demonstrates a measurable benefit on a weak connection.

Limitations: a fixed-bitrate MPEG-TS stream cannot be downshifted by the browser. Genuine quality adaptation requires upstream multi-variant HLS or a separately engineered lower-bitrate rendition. Do not claim that a client-side player can create adaptive quality from a single fixed-bitrate TS source.


## Stage 3C — sustained-starvation guard (implementation committed; deployment/runtime validation pending)

Code commit: `b8ec5769d7d765618a5e7f31a6e27dcf90bcc91a`  
File: `src/LiveDiagnostic.jsx`

The isolated AAC/MPEG-TS player now has a conservative intervention for sustained buffer starvation, in addition to the existing fatal-error Smart Recovery:

- It only arms after the stream has played at least once; initial startup is not treated as starvation.
- It waits for 15 continuous seconds in the browser's `waiting` state.
- At the end of the wait, it checks that the video is still unpaused and the current buffer-ahead is at most 0.5 seconds.
- If the buffer has recovered above that threshold, it records a watchdog observation and does not reconnect.
- If starvation is confirmed, it reuses the existing bounded Smart Recovery controller rather than creating a second retry mechanism.
- Starvation-triggered reconnects are limited to 2 per session with a 60-second cooldown. The existing overall five-consecutive-recovery ceiling remains in force.
- The diagnostic panel and copied report include starvation intervention count, cooldown, and last trigger.
- Brief waiting events are not restarted. No bitrate, stash-buffer, stream URL, relay, API, or production setting is changed.

### Stage 3C validation protocol

1. Confirm the isolated Render service is serving this commit and the build is successful.
2. On the same device, test USA NewsNation in AAC mode under a weak-but-usable Wi-Fi signal for 10–15 minutes.
3. Do not deliberately disconnect the internet; a total outage cannot sustain a live stream.
4. Send the full report. Check whether starvation interventions remain at zero during brief waits, and whether a sustained wait triggers at most one reconnect.
5. Repeat once only if the first run shows a sustained-starvation trigger. Do not run repeated tests against the provider to force failures.

**Current status:** implementation is committed to `live-player-isolated-test`; no local build or browser validation has been run for this commit. Render deployment/build is not yet verified. Do not treat Stage 3C as passed until the latest commit is Live and the runtime test confirms the behavior.

### P2P architecture gate (future Stage 6)

P2P remains deferred until the single-viewer weak-network and recovery stages pass. The intended design is optional peer assistance for compatible viewers, with direct CDN/Worker/relay delivery always available as fallback. More viewers only increase useful peer capacity when peers can upload, share the same stream/segment representation, and have compatible network/NAT conditions. A peer mesh can otherwise add overhead or make playback worse. Validate first with synthetic streams and controlled peers; never load-test the real IPTV provider without an agreed safe limit.


### Stage 3C follow-up — continued starvation observation (2026-12-01)

Code commit: `2fabd42596f1031f1f0c33990a39adce2a956de4`

A review found a gap in the first guard: if the 15-second check found more than 0.5 seconds of buffered media, it correctly avoided reconnecting but stopped checking. If that remaining buffer drained while the same `waiting` episode continued, no second check was armed.

The guard now:
- Checks again every 5 seconds during the same uninterrupted buffering episode while more than 0.5 seconds remains buffered.
- Triggers the existing bounded recovery only after the wait has lasted at least 15 seconds and buffer-ahead is at most 0.5 seconds.
- Stops rechecking when playback resumes, the video is paused, or another recovery is pending.
- Keeps the existing maximum of two starvation interventions, 60-second cooldown, and five-consecutive-recovery ceiling.

This is a targeted fix; it does not change the stream URL, relay, player configuration, API, or production services.

**Verification status:** code committed to the isolated branch. Render's latest confirmed live deployment is still the earlier Stage 3C build; the follow-up commit has not yet been deployed or build-verified. After deploying the latest branch commit, perform the ordinary 10–15 minute session. The guard can be considered validated only when a controlled/synthetic test or a naturally occurring sustained-wait event confirms the recheck and intervention paths. Do not deliberately disconnect the provider or force repeated failures.
