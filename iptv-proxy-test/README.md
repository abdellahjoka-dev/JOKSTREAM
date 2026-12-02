# JOKSTREAM isolated IPTV proxy test

This service is deliberately separate from the production JOKSTREAM site, Workers, and the Tuliprox service.

## Runtime
- Image: `ghcr.io/wireshj/iptv-proxy:latest`
- Render service: `jokstream-iptv-proxy-lab`
- Provider host: `http://nomadiptv.online:25461`

## Required Render environment variables
Set these in the Render service Environment page; never commit credentials:
- `XTREAM_BASE_URL`: already set to the provider host above
- `XTREAM_USER`: provider Xtream username
- `XTREAM_PASSWORD`: provider Xtream password

The proxy's client-side credentials are separate:
- `USER`: `jokstream_lab`
- `PASSWORD`: set in Render Environment

## Xtream endpoints
- `/player_api.php` — catalog/API
- `/get.php` — M3U playlist
- `/xmltv.php` — EPG

The service root `/` is not a web dashboard and may return 404. Test the API endpoints after the upstream Xtream credentials have been configured.

Do not connect this service to the test website until API responses and a sample live stream have been verified.
