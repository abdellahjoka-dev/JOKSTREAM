const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const KINDS = new Set(["live", "movie", "series"]);
const EXTENSIONS = new Set(["ts", "m3u8", "mp4", "mkv", "avi"]);

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
}
function cleanBase(value) {
  let result = String(value || "");
  while (result.endsWith("/")) result = result.slice(0, -1);
  return result;
}
function credentials(env) {
  if (!env.TULIPROX_BASE_URL || !env.TULIPROX_USERNAME || !env.TULIPROX_PASSWORD) throw new Error("TULIPROX_NOT_CONFIGURED");
  return { base: cleanBase(env.TULIPROX_BASE_URL), username: env.TULIPROX_USERNAME, password: env.TULIPROX_PASSWORD };
}
function apiUrl(env, action) {
  const c = credentials(env), u = new URL(c.base + "/player_api.php");
  u.searchParams.set("username", c.username); u.searchParams.set("password", c.password);
  if (action) u.searchParams.set("action", action);
  return u;
}
async function upstreamJson(env, action, cacheKey, ttl) {
  const cached = await env.CACHE.get(cacheKey, "json");
  if (cached) return cached;
  const response = await fetch(apiUrl(env, action), {
    headers: { "accept": "application/json", "user-agent": "JOKSTREAM-Engine/1.0" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error("TULIPROX_HTTP_" + response.status);
  const data = await response.json();
  await env.CACHE.put(cacheKey, JSON.stringify(data), { expirationTtl: ttl });
  return data;
}
function actions(kind) {
  if (kind === "live") return ["get_live_categories", "get_live_streams"];
  if (kind === "movie") return ["get_vod_categories", "get_vod_streams"];
  return ["get_series_categories", "get_series"];
}
async function proxyStream(request, env, url) {
  const c = credentials(env);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 4 || parts[0] !== "stream" || !KINDS.has(parts[1])) return json({ ok: false, error: "invalid_stream_path" }, 400);
  const fileParts = parts[3].split(".");
  if (fileParts.length !== 2) return json({ ok: false, error: "invalid_stream_path" }, 400);
  const id = fileParts[0], ext = fileParts[1];
  if (!id || !id.split("").every(ch => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-".includes(ch)) || !EXTENSIONS.has(ext))
    return json({ ok: false, error: "unsupported_stream_identifier" }, 400);
  const route = parts[1] === "live" ? "live" : parts[1] === "movie" ? "movie" : "series";
  const target = new URL(c.base + "/" + route + "/" + encodeURIComponent(c.username) + "/" + encodeURIComponent(c.password) + "/" + id + "." + ext);
  const headers = new Headers();
  ["range", "if-range", "user-agent", "accept"].forEach(n => { const v = request.headers.get(n); if (v) headers.set(n, v); });
  const upstream = await fetch(target, { method: request.method, headers, redirect: "follow" });
  const out = new Headers();
  ["content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag"].forEach(n => {
    const v = upstream.headers.get(n); if (v) out.set(n, v);
  });
  out.set("cache-control", "no-store"); out.set("x-content-type-options", "nosniff");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
async function publicApi(url, env) {
  const p = url.pathname.split("/").filter(Boolean);
  if (p.length === 4 && p[0] === "api" && p[1] === "v1" && p[3] === "categories") {
    const kind = p[2]; if (!KINDS.has(kind)) return json({ ok: false, error: "invalid_media_type" }, 400);
    const data = await upstreamJson(env, actions(kind)[0], "catalog:v1:" + kind + ":categories", 900);
    return json({ ok: true, kind: kind, data: data });
  }
  if (p.length === 4 && p[0] === "api" && p[1] === "v1" && p[3] === "items") {
    const kind = p[2]; if (!KINDS.has(kind)) return json({ ok: false, error: "invalid_media_type" }, 400);
    const page = Math.max(1, Math.min(100000, Number(url.searchParams.get("page") || 1)));
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
    const category = url.searchParams.get("category") || "";
    const query = (url.searchParams.get("q") || "").trim().toLowerCase();
    const data = await upstreamJson(env, actions(kind)[1], "catalog:v1:" + kind + ":items", 300);
    const rows = Array.isArray(data) ? data : [];
    const filtered = rows.filter(row => {
      const rowCategory = String(row.category_id || row.category || "");
      const name = String(row.name || row.title || "").toLowerCase();
      return (!category || rowCategory === category) && (!query || name.includes(query));
    });
    const start = (page - 1) * limit;
    return json({ ok: true, kind: kind, page: page, limit: limit, total: filtered.length,
      pages: Math.ceil(filtered.length / limit), items: filtered.slice(start, start + limit) });
  }
  return null;
}
async function health(env) {
  const configured = Boolean(env.TULIPROX_BASE_URL && env.TULIPROX_USERNAME && env.TULIPROX_PASSWORD);
  const d1 = await env.DB.prepare("SELECT 1 AS ok").first();
  await env.CACHE.get("engine:health");
  return { ok: true, service: "JOKSTREAM Cloudflare Engine", upstream_configured: configured,
    storage: { d1: d1 && d1.ok === 1, kv: true, r2_binding: true },
    note: "The D1/R2 durable importer remains gated on a verified Tuliprox API and pagination contract." };
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url), requestId = crypto.randomUUID();
    if (url.pathname === "/health" || url.pathname === "/api/v1/health") {
      try { return json({ ...(await health(env)), request_id: requestId }); }
      catch { return json({ ok: false, error: "storage_unavailable", request_id: requestId }, 503); }
    }
    if (url.pathname.startsWith("/stream/")) {
      try { return await proxyStream(request, env, url); }
      catch (e) {
        const status = String(e && e.message) === "TULIPROX_NOT_CONFIGURED" ? 503 : 502;
        return json({ ok: false, error: status === 503 ? "upstream_not_configured" : "upstream_unavailable", request_id: requestId }, status);
      }
    }
    if (url.pathname === "/internal/refresh" && request.method === "POST") {
      if (!env.ENGINE_ADMIN_TOKEN || request.headers.get("authorization") !== "Bearer " + env.ENGINE_ADMIN_TOKEN)
        return json({ ok: false, error: "unauthorized", request_id: requestId }, 401);
      return json({ ok: false, error: "refresh_pipeline_not_enabled", detail: "Enable after actual Tuliprox pagination and output schema are verified.", request_id: requestId }, 501);
    }
    try {
      const response = await publicApi(url, env);
      if (response) return response;
    } catch (e) {
      const status = String(e && e.message) === "TULIPROX_NOT_CONFIGURED" ? 503 : 502;
      return json({ ok: false, error: status === 503 ? "upstream_not_configured" : "catalogue_upstream_failed", request_id: requestId }, status);
    }
    return json({ ok: false, error: "not_found", request_id: requestId }, 404);
  },
  async scheduled(controller, env) {
    if (controller.cron !== "*/10 * * * *") return;
    if (!env.TULIPROX_HEALTH_URL) {
      console.log(JSON.stringify({ task: "tuliprox_keepalive", ok: false, reason: "health_url_not_configured" }));
      return;
    }
    const started = Date.now();
    try {
      const response = await fetch(env.TULIPROX_HEALTH_URL, {
        headers: { "user-agent": "JOKSTREAM-KeepAlive/1.0", "cache-control": "no-cache" },
        signal: AbortSignal.timeout(10000)
      });
      try { await response.body?.cancel(); } catch {}
      console.log(JSON.stringify({ task: "tuliprox_keepalive", ok: response.ok, status: response.status, elapsed_ms: Date.now() - started }));
    } catch {
      console.log(JSON.stringify({ task: "tuliprox_keepalive", ok: false, elapsed_ms: Date.now() - started, error: "health_request_failed" }));
    }
  }
};
