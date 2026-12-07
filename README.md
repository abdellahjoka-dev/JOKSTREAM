# VISTORA

Premium, mobile-first entertainment interface for movies, series, episodes and live TV.

## Platform
- Cloudflare Pages is the web application host.
- GitHub is the source of truth and deploy pipeline.
- Provider catalogues and media playback are served through protected server-side gateways.
- Provider credentials and gateway tokens must remain in Cloudflare secrets and must never be exposed to browser code.

## Build
```bash
npm install
npm run build
```

The Vite production output is `dist/`.

## Security
- Public visitors use same-origin Pages Functions endpoints only.
- Upstream gateway credentials are stored as Pages secrets.
- Do not commit provider credentials, private playlists, API secrets, or personal subscription URLs.

Provider-owned VOD catalogue and playback are routed through the VISTORA Pages Function; live TV remains behind its authenticated gateway.
