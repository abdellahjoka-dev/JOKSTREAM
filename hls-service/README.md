# VISTORA FFmpeg HLS gateway

This service is the media-format adapter for live TV. It does not own the channel catalogue and does not connect to Tuliprox or the provider directly.

## Request path

Browser → Cloudflare Pages Function → this HLS service → jalokaahmed child Worker → existing master proxy.

The child Worker remains the authenticated relay to the master proxy. FFmpeg reads its absolute /stream/{id} URL server-to-server, converts the incoming MPEG-TS stream to HLS, and converts audio to AAC. The browser receives only same-origin /api/live/hls/... URLs.

## Runtime

Deploy this directory as a Docker web service. The Dockerfile installs FFmpeg in the runtime image. Keep one instance: HLS session state and temporary segment files are held locally in memory and the instance's temporary directory.

Recommended initial settings:
- HLS_AUDIO_CODEC=aac
- HLS_VIDEO_CODEC=copy
- HLS_SEGMENT_SECONDS=4
- MAX_HLS_SESSIONS=2
- FFMPEG_PATH=/usr/bin/ffmpeg

## Required secrets / environment

On the HLS service:
- LIVE_GATEWAY_URL: base URL of the existing child Worker.
- LIVE_CHILD_TOKEN: the existing bearer token accepted by that child Worker.
- HLS_SERVICE_TOKEN: a new long random secret used to authenticate Pages Function requests.
- STREAM_SIGNING_SECRET: a stable long random HMAC secret for stream tickets.

On Cloudflare Pages:
- LIVE_HLS_URL: the HLS service base URL.
- LIVE_HLS_SERVICE_TOKEN: exactly the same value as the HLS service's HLS_SERVICE_TOKEN.

Never expose either token in browser code. Do not configure multiple HLS instances until session state is moved to shared storage or requests are pinned to one instance.

## Verification sequence

1. GET /health returns HTTP 200 and ffmpegAvailable: true.
2. Through the site origin, GET /api/live/hls-ticket/{channelId} returns an HLS URL beginning with /api/live/hls/.
3. Fetch the returned manifest; it must contain segment URLs on the same site origin.
4. Fetch the first segment and confirm Content-Type: video/mp2t and non-empty bytes.
5. Confirm playback on Android Chrome and iPhone Safari. A successful build or manifest response alone is not proof of playback.

The service is intentionally limited to live playback. It does not change the catalogue, VOD, jokflix, or the existing master/child proxy behavior.
