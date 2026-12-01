FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY live-audio-relay-test/server.mjs ./server.mjs
ENV NODE_ENV=production
EXPOSE 10000
CMD ["node", "/app/server.mjs"]
