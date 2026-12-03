# JOKSTREAM Dispatcharr test

This folder is an isolated Dispatcharr experiment. It does not modify the existing JOKSTREAM site, the current Live player, `jokstream-api`, or `jokflix`.

## Purpose

First prove that Dispatcharr can connect to the IPTV provider and import the channel list. Only after that succeeds, test stream playback and audio on iPhone/Safari. Do not connect this test to the public JOKSTREAM site yet.

## Deployment files

- `docker-compose.yml`: official Dispatcharr All-in-One (AIO) container for a Docker host.
- `render.yaml`: optional Render Blueprint for a temporary proof-of-connection test using the official prebuilt image.

AIO is intentionally selected for the first test because it is the simplest supported installation. It bundles the app, PostgreSQL, and Redis in one container. The official persistent data directory is `/data`.

## Important Render limitation

The Render Blueprint currently uses the **Free** plan and intentionally has no persistent disk, to avoid creating paid resources without your approval. Render Free services can sleep and their filesystem is ephemeral. Therefore:
- use it only to test startup and provider connectivity;
- assume the admin account, provider credentials, imported channels, and settings can be lost after a restart, redeploy, or instance replacement;
- do not use it as the permanent IPTV backend.

For a lasting deployment, choose a paid service with a persistent disk mounted at `/data`, or a suitable VPS/Oracle Cloud host. A database alone does not replace Dispatcharr's complete `/data` directory.

## Before deploying to Render

1. Open the Render Blueprint using this branch: `dispatcharr-setup`.
2. Select `dispatcharr/render.yaml` as the Blueprint file path if Render asks for it.
3. Review the service name, region, and Free plan.
4. Render will ask for `DISPATCHARR_SETUP_ALLOWED_IP`. Enter only your current public IP as a single IP/CIDR (for example `203.0.113.10/32`). Do not use `0.0.0.0/0`.
5. Apply only when you are ready to create the separate test service.

The setup-IP setting is only for the first-time administrator initialization. Remove it after creating the administrator if it is no longer needed.

## First connection test

1. Open the Dispatcharr URL supplied by Render.
2. Create the Dispatcharr administrator account.
3. Open **M3U & EPG Manager** and add the provider as **Xtream Codes**.
4. Enter the provider URL, username, and password directly in Dispatcharr's UI. Never commit them to GitHub or send them in chat.
5. Save, wait for the import, and record whether categories/channels load and how long it takes.
6. Do not change the existing Tuliprox service or current JOKSTREAM Workers during this test.

## Playback and iPhone test (only after import succeeds)

Test the same working channels on Android and iPhone Safari. Compare video start time, stability, audio codec/output, channel switching, and whether the stream continues playing. Dispatcharr's output profiles include audio conversion options, but AAC/iPhone compatibility must be proven with an actual Safari test; it is not guaranteed by configuration alone.

## Local Docker test

From this directory:

```bash
docker compose up -d
```

Then open `http://localhost:9191`.

## Official references

- [Dispatcharr installation guide](https://github.com/Dispatcharr/Dispatcharr-Docs/blob/main/docs/en/installation.md)
- [Official AIO Compose file](https://github.com/Dispatcharr/Dispatcharr/blob/main/docker/docker-compose.aio.yml)
- [Dispatcharr getting started](https://github.com/Dispatcharr/Dispatcharr-Docs/blob/main/docs/en/getting-started.md)
- [Render Blueprint specification](https://render.com/docs/blueprint-spec)
