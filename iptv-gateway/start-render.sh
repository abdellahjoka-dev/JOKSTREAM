#!/bin/sh
set -eu

# The upstream image enters its built-in setup wizard when config.yml and
# source.yml do not exist yet. Keep that wizard on its native port.
cd /app
/app/tuliprox -s -p /app/config &
TULIPROX_PID=$!

# Give the setup/API listener a moment to bind before Render's health checks.
sleep 3
socat TCP-LISTEN:10000,reuseaddr,fork TCP:127.0.0.1:8901 &
SOCAT_PID=$!

# Tuliprox is the main process. If it exits, stop the container.
wait "$TULIPROX_PID"
