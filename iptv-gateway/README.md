# JOKSTREAM IPTV Gateway (isolated test)

This directory is a separate Tuliprox deployment. It does not modify the JOKSTREAM frontend, `jokflix`, or the existing `jokstream-api`.

## Why Tuliprox

Tuliprox is a single Rust service with embedded storage. Its current documentation describes Xtream input/output, an administration Web UI, disk-based playlist processing, scheduled refreshes, configuration hot reload, stream sharing, and an Xtream-compatible output API.

The gateway is configured with `disk_based_processing: true` because the supplied M3U file is exceptionally large. The source credentials and generated provider configuration are deliberately excluded from Git.

## Files and persistence

- `compose.yaml`: one-container deployment; no PostgreSQL, Redis, Celery, or separate worker stack.
- `config/config.yml`: low-memory/disk-backed defaults.
- `data/`: Tuliprox's embedded catalogue/index data.
- `cache/`: cached provider resources.
- `backup/`: configuration backups.

All data directories are bind-mounted beside this file so they survive container restarts and image updates. Back them up before upgrading.

## Deploy on an Ubuntu VPS

Install Docker Engine and the Docker Compose plugin first. Then:

```bash
sudo mkdir -p /opt/jokstream-iptv-gateway
sudo chown -R "$USER":"$USER" /opt/jokstream-iptv-gateway
```

Copy this `iptv-gateway` directory to `/opt/jokstream-iptv-gateway`, then run:

```bash
cd /opt/jokstream-iptv-gateway
cp .env.example .env
docker compose pull
docker compose up -d
docker compose logs -f --tail=100
```

The service binds to `127.0.0.1:8901` only. Do not expose port 8901 directly to the public internet. Access it through a properly authenticated HTTPS reverse proxy, or temporarily through an SSH tunnel:

```bash
ssh -L 8901:127.0.0.1:8901 YOUR_VPS_USER@YOUR_VPS_IP
```

Then open `http://127.0.0.1:8901` on the computer running the SSH tunnel and complete the first-run Web UI setup. Create a strong, unique Tuliprox administrator password.

## First provider setup

In Tuliprox's Web UI:

1. Open the Source Editor and add one Xtream input.
2. Enter the current provider Server URL, Username and Password there. Do not put these values in Git, this README, or a public issue.
3. Create one target that publishes Xtream output.
4. Enable live-stream sharing for the target if supported by the selected target options.
5. For the first connectivity test, use redirect mode to avoid sending video bandwidth through the VPS. This does not hide the provider stream URL from the player.
6. After confirming catalogue and playback, test reverse-proxy mode. Reverse mode hides the provider URL from the player but sends video traffic through the VPS, so VPS bandwidth and concurrent-stream capacity must be measured before production.
7. Trigger the first provider update manually and inspect the update result before connecting JOKSTREAM.

## Daily credential renewal

When the provider sends new credentials:

1. Edit the existing Xtream input in the Web UI; keep its input name unchanged.
2. Save the new Server URL, Username and Password.
3. Use the input's **Force Update** action so the new account is fetched instead of reusing an old cache.
4. Confirm the update completed successfully and that the previous usable target is still available before changing any site configuration.

The public JOKSTREAM-facing output account should remain separate from the provider account. This is what allows the site endpoint and its local credentials to remain stable while upstream credentials rotate.

## Catalogue refresh policy

Start with manual refreshes during validation. Once the first large sync is stable, configure a conservative schedule (for example, once every 12 hours) and observe provider rate limits and memory/disk use. New channels, renamed entries, movies, and series episodes can then appear after a successful refresh. Keep the last known-good target if a provider refresh fails or returns an unexpectedly empty catalogue.

Do not run repeated full refreshes while diagnosing playback. Use the per-input update controls and inspect Tuliprox's update details first.

## JOKSTREAM integration — not enabled yet

After the gateway passes validation, point a separate test configuration of JOKSTREAM at its Xtream-compatible output. Do not change the production `jokstream-api` or `jokflix` during this phase.

Before production, verify:
- initial full catalogue import completes without OOM;
- a second refresh reuses cached data as expected;
- changing provider credentials and forcing an update works;
- renamed channels and new VOD/series episodes are reflected;
- live playback works in the existing browser player and on iPhone;
- simultaneous viewers behave within provider and VPS limits;
- restart/redeploy preserves the catalogue and credentials;
- HTTPS, admin authentication, firewall rules, backups and logs are in place.

A small VPS can reduce application memory use, but it cannot guarantee uninterrupted playback. The provider's connection limits, source-stream stability, VPS network capacity, and reverse-proxy bandwidth remain independent limits.
