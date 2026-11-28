# JOKSTREAM

Mobile-first streaming interface for phones, desktop browsers, Smart TVs and Fire TV devices.

## Services
- `jokstream-api`: live channel catalogue and live stream proxy.
- `jokflix`: metadata enrichment API.
- Vidsrc: movie and series catalogue availability and embedded playback.

The frontend only lists Vidsrc-resolved titles. TMDB metadata (through jokflix) enriches a confirmed provider title; it is not used to invent additional catalogue entries.

## Local development
```bash
npm install
npm run dev
```

## Render
This repository includes a static-site Blueprint. Build command: `npm install --no-audit --no-fund && npm run build`; publish directory: `dist`.

Do not commit provider credentials, private playlists, API secrets, or personal subscription URLs.