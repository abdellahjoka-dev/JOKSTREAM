const ORIGIN = "https://jokstream-vod.watch-free.workers.dev";
const METHODS = new Set(["GET", "HEAD"]);

function fail(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
  });
}

export async function onRequest({ request, params }) {
  if (!METHODS.has(request.method)) return fail("Method not allowed", 405);
  const path = Array.isArray(params.path) ? params.path.join("/") : String(params.path || "");
  const imageMatch = path.match(/^image\/(a|b)\/([A-Za-z0-9._-]{1,120})$/);
  const allowed =
    path === "catalog" || path === "categories" || path === "search" ||
    /^item\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^series\/[0-9]{1,20}\/episodes$/.test(path) ||
    /^media\/[A-Za-z0-9_-]{1,120}$/.test(path) || !!imageMatch;
  if (!allowed) return fail("Not found", 404);

  const incoming = new URL(request.url);
  if (imageMatch) {
    const host = imageMatch[1] === "a" ? "172.110.220.61" : "23.227.147.172";
    let image;
    try {
      image = await fetch("http://" + host + ":80/images/" + imageMatch[2], {method:request.method, redirect:"manual"});
    } catch {
      return fail("Artwork source unavailable", 502);
    }
    const imageHeaders = new Headers();
    for (const key of ["content-type", "content-length", "etag", "last-modified"]) {
      const value = image.headers.get(key);
      if (value) imageHeaders.set(key, value);
    }
    imageHeaders.set("cache-control", "public, max-age=86400");
    imageHeaders.set("x-content-type-options", "nosniff");
    return new Response(request.method === "HEAD" ? null : image.body, {status:image.status, headers:imageHeaders});
  }
  // VOD 0.4.15 exposes API routes under /api; media remains at /media.
  const upstreamPath = path === "media" || path.startsWith("media/")
    ? "/" + path
    : "/api/" + path;
  const target = new URL(upstreamPath, ORIGIN);
  if (path === "catalog") {
    const type = incoming.searchParams.get("type");
    if (!["movie", "series"].includes(type)) return fail("Invalid catalogue type", 400);
    target.searchParams.set("type", type);
    target.searchParams.set("page", String(Math.max(1, Math.min(100000, Number(incoming.searchParams.get("page") || 1)))));
    target.searchParams.set("limit", String(Math.max(1, Math.min(100, Number(incoming.searchParams.get("limit") || 30)))));
  } else if (path === "search") {
    const q = (incoming.searchParams.get("q") || "").slice(0, 100);
    if (q) target.searchParams.set("q", q);
  }

  const headers = new Headers({ accept: request.headers.get("accept") || "*/*" });
  for (const key of ["range", "if-range", "if-none-match"]) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }

  let upstream;
  try {
    upstream = await fetch(target.toString(), { method: request.method, headers, redirect: "manual" });
  } catch {
    return fail("VOD provider gateway unavailable", 502);
  }

  const out = new Headers();
  for (const key of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = upstream.headers.get(key);
    if (value) out.set(key, value);
  }
  out.set("x-content-type-options", "nosniff");
  out.set("cache-control", path.startsWith("media/") ? "no-store" : "private, max-age=30");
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
      return new Response(JSON.stringify(rewrite(payload)), {status:upstream.status,headers:out});
    } catch {
      return fail("Invalid VOD gateway response", 502);
    }
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
}
