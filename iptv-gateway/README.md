# JOKSTREAM IPTV Gateway — isolated Render test

This is a separate Tuliprox experiment. It does not modify the JOKSTREAM frontend, `jokflix`, or the existing `jokstream-api`.

## Why Tuliprox

Tuliprox is a single Rust service with embedded storage. Its current documentation describes Xtream/M3U inputs and outputs, a browser administration UI, scheduled refreshes, stream sharing, and disk-based playlist processing. The latter is specifically recommended by its documentation for very large playlists (over 500,000 entries) because it trades disk I/O for lower RAM use.

The supplied playlist is very large, so the persistent-VPS baseline in `config/config.yml` enables `disk_based_processing: true` and disables parallel processing for the first controlled test.

## Render test deployment

The isolated Render test is built from `Dockerfile` on branch `iptv-gateway-tuliprox-test`. The Dockerfile uses the official `ghcr.io/euzu/tuliprox-alpine:latest` image and adds a small TCP port adapter: Render routes web traffic to port 10000, while Tuliprox's built-in first-run setup wizard listens on port 8901.

The startup wrapper launches the upstream setup wizard and forwards port 10000 to 8901. No provider credentials are included in this repository.

Render Free is only for a temporary test:
- 512 MiB RAM and one instance.
- The service spins down after 15 minutes without inbound traffic.
- Its filesystem is ephemeral; local files are lost when it spins down, restarts, or redeploys.
- Free services cannot attach persistent disks.

Consequently, do not enter a production provider subscription or rely on this test service for continuous streaming. It is suitable only to verify that the container starts and the administration setup page responds. A persistent production deployment needs a paid Render service with a disk or a VPS with persistent storage. No paid resource is provisioned by this repository.

## First-run sequence

1. Open the Render service URL after its deploy becomes Live.
2. Complete Tuliprox's first-run setup and secure the administration UI.
3. For a short connectivity test only, enter an authorized Xtream source and create one Xtream target.
4. Keep the output in redirect mode initially. This avoids routing the video bytes through Render while validating the catalogue and one stream.
5. Do not import the full large catalogue until startup, memory, and disk behavior have been checked.

## Daily provider credential changes

The intended production workflow is to edit the existing Xtream input in Tuliprox's Web UI when the provider sends a new Server URL, Username, and Password, then run Force Update and verify the update result. Keep the input and target names stable so the site-facing output can remain stable.

This Render Free test cannot reliably retain those changes across sleep/restart because its filesystem is ephemeral. Persistent credential and catalogue storage must be added before treating the service as a real gateway.

## Local Docker deployment

On a persistent VPS, copy this directory to the host, then:

```bash
cp .env.example .env
# Set TULIPROX_WEB_SECRET to a unique 64-character hex value.
docker compose up -d
docker compose logs -f --tail=100
```

Open `http://localhost:8901`. The bind-mounted `config`, `data`, `cache`, and `backup` directories survive container restarts on the VPS.

## JOKSTREAM integration — not enabled

Do not change the production JOKSTREAM API endpoints during this phase. After a persistent deployment is available, test the gateway's Xtream output separately and verify:
- initial catalogue import completes without OOM;
- a second refresh reuses cached data as expected;
- new credentials and Force Update work;
- renamed channels and new VOD/series episodes are reflected;
- live playback works in the existing browser player and on iPhone;
- simultaneous viewers stay within provider and VPS connection/bandwidth limits;
- restart/redeploy preserves the catalogue and credentials.

A proxy cannot guarantee uninterrupted playback by itself. Provider limits, source-stream stability, VPS network capacity, and reverse-proxy bandwidth remain independent constraints.
