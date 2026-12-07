const ALLOWED_METHODS = new Set(["GET", "HEAD"]);
const UPSTREAM_PATHS = new Set(["categories", "channels", "search"]);

function errorResponse(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

function copyHeaders(upstream, streaming = false) {
  const headers = new Headers();
  for (const name of [
    "content-type", "content-length", "content-range",
    "accept-ranges", "etag", "last-modified"
  ]) {
    if (upstream.headers.has(name)) headers.set(name, upstream.headers.get(name));
  }
  headers.set("x-content-type-options", "nosniff");
  headers.set("cache-control", streaming ? "no-store" : "private, max-age=30");
  return headers;
}

export async function onRequest({ request, env, params }) {
  if (!ALLOWED_METHODS.has(request.method)) {
    return errorResponse("Method not allowed", 405);
  }

  const token = env.LIVE_CHILD_TOKEN;
  const gateway = env.LIVE_GATEWAY_URL;
  if (!token || !gateway) {
    return errorResponse("Live gateway is not configured", 503);
  }

  const rawPath = Array.isArray(params.path) ? params.path.join("/") : String(params.path || "");
  const incoming = new URL(request.url);
  let target;
  let headers = new Headers({
    authorization: "Bearer " + token,
    accept: request.headers.get("accept") || "*/*"
  });
  let streamResponse = false;

  if (UPSTREAM_PATHS.has(rawPath)) {
    target = new URL("/api/" + rawPath, gateway);
    const page = Math.max(1, Math.min(10000, Number(incoming.searchParams.get("page") || 1)));
    const limit = Math.max(1, Math.min(250, Number(incoming.searchParams.get("limit") || 100)));
    target.searchParams.set("page", String(page));
    target.searchParams.set("limit", String(limit));
    if (rawPath === "channels" || rawPath === "search") {
      const categoryId = incoming.searchParams.get("category_id");
      const query = incoming.searchParams.get("q");
      if (categoryId) target.searchParams.set("category_id", categoryId.slice(0, 100));
      if (query) target.searchParams.set("q", query.slice(0, 120));
    }
  } else {
    const hlsTicket = rawPath.match(/^hls-ticket\/([0-9]{1,12})$/);
    const hlsFile = rawPath.match(/^hls\/([0-9]{1,12})\/(index\.m3u8|seg-[0-9]{6}\.ts)$/);
    const legacyStream = rawPath.match(/^stream\/([0-9]+)\.ts$/);

    if (hlsTicket || hlsFile) {
      const hlsUrl = env.LIVE_HLS_URL;
      const hlsToken = env.LIVE_HLS_SERVICE_TOKEN;
      if (!hlsUrl || !hlsToken) return errorResponse("HLS gateway is not configured", 503);
      headers = new Headers({
        authorization: "Bearer " + hlsToken,
        accept: request.headers.get("accept") || "*/*"
      });
      if (hlsTicket) {
        target = new URL("/api/stream-ticket/" + hlsTicket[1], hlsUrl);
        target.searchParams.set("mode", "hls-aac");
        target.searchParams.set("ext", "ts");
      } else {
        target = new URL("/stream-hls/" + hlsFile[1] + "/" + hlsFile[2], hlsUrl);
        for (const [key, value] of incoming.searchParams) target.searchParams.set(key, value);
        streamResponse = true;
      }
    } else if (legacyStream) {
      target = new URL("/stream/" + legacyStream[1], gateway);
      const range = request.headers.get("range");
      if (range) headers.set("range", range);
      const ifRange = request.headers.get("if-range");
      if (ifRange) headers.set("if-range", ifRange);
      streamResponse = true;
    } else {
      return errorResponse("Not found", 404);
    }
  }

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      redirect: "manual"
    });
  } catch {
    return errorResponse(streamResponse ? "HLS stream gateway unavailable" : "Live gateway unavailable", 502);
  }

  if (rawPath.startsWith("hls-ticket/")) {
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      return errorResponse("HLS ticket request failed: " + detail.slice(0, 180), upstream.status);
    }
    let payload;
    try { payload = await upstream.json(); } catch { return errorResponse("Invalid HLS ticket response", 502); }
    if (!payload?.token || !payload?.expiresAt) return errorResponse("Incomplete HLS ticket response", 502);
    const id = rawPath.split("/")[1];
    const streamUrl = new URL("/api/live/hls/" + id + "/index.m3u8", incoming.origin);
    streamUrl.searchParams.set("ext", "ts");
    streamUrl.searchParams.set("token", payload.token);
    return new Response(JSON.stringify({
      url: streamUrl.pathname + streamUrl.search,
      mode: "hls-aac",
      expiresAt: payload.expiresAt
    }), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
      }
    });
  }

  const responseHeaders = copyHeaders(upstream, streamResponse);
  if (!streamResponse && (upstream.headers.get("content-type") || "").includes("application/json") && request.method !== "HEAD") {
    try {
      const payload = await upstream.json();
      const rewrite = value => {
        if (typeof value === "string") {
          try {
            const url = new URL(value);
            const source = url.hostname === "172.110.220.61" ? "a" : url.hostname === "23.227.147.172" ? "b" : "";
            const match = url.pathname.match(/^\/images\/([A-Za-z0-9._-]{1,120})$/);
            if (source && match) return incoming.origin + "/api/vod/image/" + source + "/" + match[1];
          } catch {}
          return value;
        }
        if (Array.isArray(value)) return value.map(rewrite);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v)]));
        return value;
      };
      return new Response(JSON.stringify(rewrite(payload)), { status: upstream.status, headers: responseHeaders });
    } catch {
      return errorResponse("Invalid live gateway response", 502);
    }
  }

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders
  });
}
