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
  const allowed =
    path === "catalog" || path === "categories" || path === "search" ||
    /^item\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^series\/[0-9]{1,20}\/episodes$/.test(path) ||
    /^media\/[A-Za-z0-9_-]{1,120}$/.test(path);
  if (!allowed) return fail("Not found", 404);

  const incoming = new URL(request.url);
  const target = new URL("/" + path, ORIGIN);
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
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
}
