# JOKSTREAM IPTV Gateway — isolated Tuliprox test

This branch is isolated from the public JOKSTREAM site. It does not modify the frontend, `jokflix`, or the production `jokstream-api`.

## Correct topology

```text
Original Xtream provider
        │ (Tuliprox only)
        ▼
Tuliprox — private Xtream/M3U gateway
        │
        ▼
Cloudflare catalog/API layer — reads Tuliprox only
        │
        ▼
JOKSTREAM viewers
```

The original provider credentials must never be copied into Cloudflare, the website, or Git. Store them only in Tuliprox's protected input configuration. When credentials rotate, update the existing Tuliprox input while preserving its stable input and target names, then force a refresh and verify the resulting output.

## Latest playlist inspected: playlist_Seta6677_plus.m3u

The newest supplied file was inspected locally. Its URLs and embedded credentials are intentionally not copied into this repository or this report.

| Measurement | Result |
|---|---:|
| File size | 273,202,930 bytes (about 261 MiB) |
| `#EXTINF` entries | 1,125,979 |
| Distinct `group-title` values | 221 |
| `Series-*` groups | 507,956 entries |
| `Movie-*` groups | 54,106 entries |
| `Server*` groups | 549,505 entries (mixed; do not treat as a content type) |
| `.mkv` URLs | 695,759 |
| `.mp4` URLs | 336,562 |
| `.avi` URLs | 49,388 |
| `.ts` URLs | 43,428 |

Important classification notes:
- The playlist is a mixed M3U catalogue, not a pure live-channel list.
- `Series-*` and `Movie-*` group names are useful initial hints, not proof that every row is correctly typed.
- `Server 1`, `Server 1 NEW`, `Server 2`, and similar groups are mixed server buckets, not genres or content types. Their entries must be classified from metadata, URL suffix, and provider API evidence before being exposed to viewers.
- A `.ts` suffix alone does not prove a row is Live; some providers also use TS for VOD.
- The source file did not expose a reliable SxxExx pattern in the tested title/URL scan. Do not fabricate season/episode relationships. Prefer Tuliprox Xtream metadata when available; otherwise preserve the raw title and group until a verified mapping exists.
- Keep original logo URLs as metadata, but let Tuliprox rewrite/cache them. Never expose source credentials embedded in URLs.

## Scale and hosting warning

This playlist contains over 1.1 million entries. Do not import it into the current Render Free instance. The Free service has 512 MiB RAM, sleeps after inactivity, and has ephemeral storage; it is only a startup/setup smoke test. It is not suitable for this catalogue, persistent credentials, or live streaming.

The persistent-VPS baseline in `config/config.yml` uses Tuliprox's disk-based processing and disables parallel processing for the first large import. Start with a controlled import and measure memory, disk, import time, and restart recovery before enabling more concurrency. The configuration is a VPS baseline; the current Render setup-mode container does not mount it.

## Tuliprox streaming configuration

The config keeps stream buffering disabled initially to avoid unnecessary RAM use. It enables initial connection retries, a stable rewrite secret, resource caching, and HLS session continuity. It does **not** enable the HLS segment cache or shared-stream fan-out globally yet.

Shared live streams are configured on the target's `source.yml` options, not by adding an invented key to the global config. Enable MPEG-TS/HLS sharing only after the actual source format is identified and memory capacity is measured. MPEG-TS shared streams require at least about 12 MiB RAM per active shared channel, so enabling it for hundreds of channels on a small instance can exhaust memory.

## AAC / iPhone audio compatibility

Tuliprox is a playlist and stream gateway; it does not perform general-purpose audio transcoding. Changing an M3U setting or wrapping a TS URL as HLS will not convert AC-3/E-AC-3/unsupported AAC profiles into iPhone-compatible audio.

The previous iPhone/Safari investigation identified the safe playback requirements:
1. Safari on iPhone should receive native HLS through the HTML video element; do not rely on hls.js as the only playback path on iOS.
2. Prefer AAC-LC, stereo (2 channels), 48 kHz audio in an HLS-compatible transport. Do not assume the provider's audio codec is AAC-LC just because the stream plays on Android or a desktop player.
3. Probe representative source channels with FFprobe before deciding whether transcoding is required. Record codec, profile, sample rate, channel count, container, and whether the stream is TS or HLS.
4. If the source uses AC-3/E-AC-3 or an AAC profile Safari cannot decode, test Dispatcharr's built-in `Web Player (AAC Audio)` output profile as a separate, isolated experiment. Dispatcharr documents an output-profile path that transcodes AC-3 to AAC for browser/mobile clients, with one shared transcode process per active channel/profile pair. Keep the original/native output untouched for other IPTV clients.
5. Dispatcharr output profiles require FFmpeg `pipe:0` input and `pipe:1` output and MPEG-TS output. Start with the built-in profile instead of inventing a custom FFmpeg command. Validate on a real iPhone Safari session before considering integration.

Do not insert Dispatcharr into the agreed production path yet: the Cloudflare layer must continue to pull only from Tuliprox. Dispatcharr is an isolated AAC feasibility test, not a production dependency. If the test proves necessary, design the iPhone-specific delivery route separately without changing the existing JOKSTREAM live player or production Worker until verified.

## First controlled rollout

1. Run Tuliprox on persistent storage, not Render Free, for the full import.
2. Configure one Xtream input using the current provider credentials only inside Tuliprox.
3. Create a stable Xtream target and verify Live, Movies, Series, seasons, episodes, and artwork.
4. Import a small representative subset first; then scale up with disk-based processing.
5. Test one TS live stream, one HLS live stream if available, one movie, and one episode.
6. Probe audio codecs and run the isolated iPhone AAC test described above.
7. Only after these checks should Cloudflare be configured to ingest Tuliprox's output. Do not change production `jokstream-api` or `jokflix` in this phase.

## Local persistent Docker deployment

Copy `.env.example` to `.env`, set both secrets to unique random values, then run:

```bash
docker compose up -d
docker compose logs -f --tail=100
```

Use a persistent host volume for `config`, `data`, `cache`, and `backup`. Never commit `.env`, provider URLs, usernames, passwords, or exported playlists.
