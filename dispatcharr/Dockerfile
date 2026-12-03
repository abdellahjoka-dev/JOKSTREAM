FROM ghcr.io/dispatcharr/dispatcharr:latest

# Render does not create the image's declared /data volume on this free test service.
# Create a writable ephemeral directory so Dispatcharr can complete first startup.
USER root
RUN mkdir -p /data && chmod 0777 /data
