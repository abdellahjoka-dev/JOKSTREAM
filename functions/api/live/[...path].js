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
  const target = new URL("/" + upstreamPath, gateway);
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

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders
  });
}
