FROM ghcr.io/euzu/tuliprox-alpine:latest

# Render routes web traffic to PORT=10000. Tuliprox's first-run setup
# listener defaults to 8901, so forward the TCP connection without
# changing the HTTP payload or stream responses.
RUN apk add --no-cache socat
COPY start-render.sh /usr/local/bin/start-render.sh
RUN chmod 0755 /usr/local/bin/start-render.sh

EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/start-render.sh"]
