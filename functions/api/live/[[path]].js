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
  let upstreamPath = rawPath;

  if (!UPSTREAM_PATHS.has(rawPath)) {
    const streamMatch = rawPath.match(/^stream\/([0-9]+)\.ts$/);
    if (!streamMatch) return errorResponse("Not found", 404);
    upstreamPath = "stream/" + streamMatch[1];
  }

  const incoming = new URL(request.url);
  // Catalog endpoints are under /api; the media relay is rooted at /stream.
  const gatewayPath = UPSTREAM_PATHS.has(rawPath) ? "/api/" + upstreamPath : "/" + upstreamPath;
  const target = new URL(gatewayPath, gateway);
  if (UPSTREAM_PATHS.has(rawPath)) {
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
  }

  const headers = new Headers({
    "authorization": "Bearer " + token,
    "accept": request.headers.get("accept") || "*/*"
  });
  const range = request.headers.get("range");
  if (range) headers.set("range", range);
  const ifRange = request.headers.get("if-range");
  if (ifRange) headers.set("if-range", ifRange);

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      redirect: "manual"
    });
  } catch {
    return errorResponse("Live gateway unavailable", 502);
  }

  const responseHeaders = new Headers();
  for (const name of [
    "content-type", "content-length", "content-range",
    "accept-ranges", "etag", "last-modified"
  ]) {
    if (upstream.headers.has(name)) responseHeaders.set(name, upstream.headers.get(name));
  }
  responseHeaders.set("x-content-type-options", "nosniff");
  responseHeaders.set("cache-control", upstreamPath.startsWith("stream/")
    ? "no-store"
    : "private, max-age=30");

  const contentType = upstream.headers.get("content-type") || "";
  if (contentType.includes("application/json") && request.method !== "HEAD") {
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
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,rewrite(v)]));
        return value;
      };
      return new Response(JSON.stringify(rewrite(payload)), {status:upstream.status,headers:responseHeaders});
    } catch {
      return errorResponse("Invalid live gateway response", 502);
    }
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders
  });
}
