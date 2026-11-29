# JOKSTREAM Smart Live Player — Phase 1

## Playback strategy

1. Try HLS through the existing Cloudflare `/stream/live/:id.m3u8` route first. The Worker already rewrites playlist resources back through the proxy.
2. On capable browsers with a strong connection, enable HLS.js + P2P Media Loader.
3. On weak/data-saver connections, keep P2P off and use adaptive HLS with conservative buffering.
4. If HLS fails after bounded network/media recovery, fall back to the existing MPEG-TS route with a larger stash buffer on slow links.
5. Vidsrc movie/series embeds are not changed.

## P2P policy

- P2P eligibility requires WebRTC + MediaSource, a 4G connection hint, estimated downlink >= 5 Mbps, and Data Saver disabled.
- Upload sharing is enabled only with a stronger heuristic (estimated downlink >= 8 Mbps and RTT < 120 ms). Browser Network Information does not expose a reliable uplink measurement, so this is a conservative heuristic, not a measured upload guarantee.
- Upload participation is limited by a small peer cap (4); receiving-only peers are capped at 2.
- HTTP remains the immediate path for high-demand segments; P2P is supplemental.
- Public WebTorrent trackers are configured only to make the first test possible. Do not treat them as production infrastructure: they expose peer connection metadata/IP addresses to third parties and can be unreliable. Before production, deploy a private WebTorrent-compatible tracker and set Render environment variable `VITE_P2P_TRACKERS` to a comma-separated list of `wss://` tracker URLs.
- A browser may not support the required WebRTC/MSE combination; such clients automatically use the normal HLS or MPEG-TS path.

## Required validation before merge/deploy

- Confirm `/stream/live/{channelId}.m3u8` returns an HLS manifest through Cloudflare and that all segment/key URLs remain on the Cloudflare hostname.
- Test on two devices/browsers playing the same channel; verify a peer connection and actual P2P chunk downloads in browser devtools.
- Test one weak connection with Data Saver / throttled network and confirm no P2P upload is attempted and MPEG-TS fallback remains usable.
- Test tracker unavailable, HLS manifest error, segment error, channel switch, and page close.
- Run `npm run build` and test Android Chrome, desktop Chrome/Firefox, Safari/iOS, and Smart TV browser fallback.

This branch is experimental and has not been merged or deployed. Public trackers must be replaced before production use.
