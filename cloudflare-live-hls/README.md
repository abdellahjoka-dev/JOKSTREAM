# VISTORA live HLS passthrough experiment

Isolated Cloudflare Worker + SQLite Durable Object. It does not modify Pages, iptv-stream-proxy-lab, jalokaahmed, jokstream-vod, or jokflix.

- Fixed test channel only: 175983 (USA C-SPAN).
- Source: existing Pages relay at https://vistora-eu9.pages.dev/api/live/stream/175983.ts.
- Parses MPEG-TS PAT/PMT and H.264 IDR boundaries; copies original TS packets.
- No FFmpeg, decoder, encoder, or transcoding. AC-3 remains AC-3; H.264 remains H.264.
- Rolling eight-segment HLS media playlist for native Safari testing.
- Not a general-purpose proxy.

Deploy with wrangler deploy. SQLite-backed Durable Objects are available on Workers Free subject to Cloudflare's usage limits.

Test /health and /test/175983/index.m3u8 in Safari on iPhone. Do not connect this to the production player until native playback and audible AC-3 are confirmed.

Prototype limitation: it detects IDR only when the NAL start code is in the first video PES TS packet. Some provider muxes split PSI sections or IDR data across packets and will safely time out. First playlist may take 12–22 seconds. Cloudflare Free request, CPU, and storage quotas apply; this is not unlimited free CDN distribution.
