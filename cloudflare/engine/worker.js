const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, range, if-range, user-agent, accept",
  "access-control-expose-headers": "accept-ranges, content-range, content-length, content-type, etag, last-modified, x-jokstream-cache",
  "access-control-max-age": "86400"
};
const KINDS = new Set(["live"]);
const SYNC_BATCH_CATEGORIES = 20;
const INSERT_BATCH_SIZE = 200;

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...CORS_HEADERS, ...extra } });
}
function cleanBase(value) {
  let result = String(value || "").trim();
  while (result.endsWith("/")) result = result.slice(0, -1);
  return result;
}
function credentials(env) {
  if (!env.TULIPROX_BASE_URL || !env.TULIPROX_USERNAME || !env.TULIPROX_PASSWORD) throw new Error("TULIPROX_NOT_CONFIGURED");
  return { base: cleanBase(env.TULIPROX_BASE_URL), username: env.TULIPROX_USERNAME, password: env.TULIPROX_PASSWORD };
}
function actions(kind) {
  if (kind === "live") return { categories: "get_live_categories", items: "get_live_streams" };
  if (kind === "movie") return { categories: "get_vod_categories", items: "get_vod_streams" };
  return { categories: "get_series_categories", items: "get_series" };
}
function apiUrl(env, action, categoryId) {
  const c = credentials(env);
  const u = new URL(c.base + "/player_api.php");
  u.searchParams.set("username", c.username);
  u.searchParams.set("password", c.password);
  if (action) u.searchParams.set("action", action);
  if (categoryId !== undefined && categoryId !== null) u.searchParams.set("category_id", String(categoryId));
  return u;
}
async function tuliproxJson(env, action, categoryId) {
  const response = await fetch(apiUrl(env, action, categoryId), {
    headers: { accept: "application/json", "user-agent": "JOKSTREAM-Engine/1.1" },
    signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) throw new Error("TULIPROX_HTTP_" + response.status);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("TULIPROX_INVALID_ARRAY");
  return data;
}
function categoryRow(row) {
  const id = row && (row.category_id ?? row.id);
  const name = row && (row.category_name ?? row.name);
  if (id === undefined || id === null || name === undefined || name === null) return null;
  return { id: String(id), name: String(name) };
}
function itemRow(kind, row) {
  if (!row || typeof row !== "object") return null;
  const id = kind === "series" ? (row.series_id ?? row.stream_id ?? row.id) : (row.stream_id ?? row.id);
  const name = row.name ?? row.title;
  if (id === undefined || id === null || name === undefined || name === null) return null;
  return {
    id: String(id),
    name: String(name),
    categoryId: row.category_id === undefined || row.category_id === null ? null : String(row.category_id),
    icon: row.stream_icon ? ("/resource/" + kind + "/" + encodeURIComponent(String(id)) + "/logo") : null,
    epg: row.epg_channel_id ?? null,
    added: row.added === undefined || row.added === null ? null : String(row.added),
    extension: row.container_extension ?? null
  };
}
async function putState(env, key, value) {
  await env.DB.prepare("INSERT INTO catalog_state (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(key, JSON.stringify(value), new Date().toISOString()).run();
}
async function getState(env, key) {
  const row = await env.DB.prepare("SELECT value FROM catalog_state WHERE key=?").bind(key).first();
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}
async function saveCategoryAndItems(env, kind, category, rows, runStartedAt) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO catalog_categories (media_type,category_id,category_name,updated_at) VALUES (?,?,?,?) ON CONFLICT(media_type,category_id) DO UPDATE SET category_name=excluded.category_name,updated_at=excluded.updated_at"
  ).bind(kind, category.id, category.name, now).run();

  const normalized = rows.map(row => itemRow(kind, row)).filter(Boolean);
  if (rows.length > 0 && normalized.length === 0) throw new Error("TULIPROX_INVALID_ITEM_SHAPE");
  for (let i = 0; i < normalized.length; i += INSERT_BATCH_SIZE) {
    const chunk = normalized.slice(i, i + INSERT_BATCH_SIZE);
    const statements = chunk.map(item => env.DB.prepare(
      "INSERT INTO catalog_streams (stream_id,media_type,name,category_id,stream_icon,epg_channel_id,added,container_extension,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(media_type,stream_id) DO UPDATE SET name=excluded.name,category_id=excluded.category_id,stream_icon=excluded.stream_icon,epg_channel_id=excluded.epg_channel_id,added=excluded.added,container_extension=excluded.container_extension,updated_at=excluded.updated_at"
    ).bind(item.id, kind, item.name, item.categoryId || category.id, item.icon, item.epg, item.added, item.extension, now));
    await env.DB.batch(statements);
  }

  // R2 archiving is deliberately kept out of the critical sync path.
  // D1 must continue syncing even if optional archive storage is slow or unavailable.
  return normalized.length;
}
async function startSync(env, kind) {
  const map = actions(kind);
  const categories = await tuliproxJson(env, map.categories);
  if (categories.length === 0) throw new Error("TULIPROX_CATALOGUE_NOT_READY");
  const normalized = categories.map(categoryRow);
  if (normalized.some(row => !row)) throw new Error("TULIPROX_INVALID_CATEGORY_SHAPE");
  const startedAt = new Date().toISOString();
  // catalog_sync_runs.id is an INTEGER PRIMARY KEY AUTOINCREMENT in the
  // provisioned D1 schema. Never insert a UUID into that column.
  const inserted = await env.DB.prepare("INSERT INTO catalog_sync_runs (started_at,status,details) VALUES (?,?,?) RETURNING id")
    .bind(startedAt, "running", JSON.stringify({ kind, categoryCount: normalized.length, completedCategories: 0, itemCount: 0 })).first();
  const runId = String(inserted?.id ?? "");
  const runIdNumber = Number(runId);
  if (!Number.isSafeInteger(runIdNumber) || runIdNumber <= 0) throw new Error("SYNC_RUN_ID_NOT_CREATED");
  await putState(env, "sync:" + kind, { runId, kind, startedAt, categories: normalized, cursor: 0, itemCount: 0, completedCategories: 0 });
  return { runId, categoryCount: normalized.length };
}
async function finishSync(env, state) {
  const previous = await getState(env, "catalog_ready:" + state.kind);
  if (state.itemCount === 0 && previous?.itemCount > 0) throw new Error("EMPTY_REFRESH_REFUSED");
  // Remove rows not touched by this completed snapshot; never prune during a partial run.
  await env.DB.prepare("DELETE FROM catalog_streams WHERE media_type=? AND julianday(updated_at)<julianday(?)")
    .bind(state.kind, state.startedAt).run();
  await env.DB.prepare("DELETE FROM catalog_categories WHERE media_type=? AND julianday(updated_at)<julianday(?)")
    .bind(state.kind, state.startedAt).run();
  await putState(env, "catalog_ready:" + state.kind, {
    ready: true, runId: state.runId, completedAt: new Date().toISOString(),
    categoryCount: state.categories.length, itemCount: state.itemCount
  });
  await env.DB.prepare("UPDATE catalog_sync_runs SET finished_at=?,status='complete',details=? WHERE id=?")
    .bind(new Date().toISOString(), JSON.stringify({ kind: state.kind, categoryCount: state.categories.length, completedCategories: state.completedCategories, itemCount: state.itemCount }), Number(state.runId)).run();
  state.done = true;
  await putState(env, "sync:" + state.kind, state);
  await env.CACHE.put("catalog:ready:" + state.kind, "1", { expirationTtl: 86400 });
  await env.CACHE.put("catalog:categories:" + state.kind, JSON.stringify(state.categories), { expirationTtl: 86400 });
}
async function refreshBatchUnlocked(env, kind) {
  let state = await getState(env, "sync:" + kind);
  if (!state || state.done || state.cursor >= state.categories.length) {
    const started = await startSync(env, kind);
    state = await getState(env, "sync:" + kind);
    if (!state) throw new Error("SYNC_STATE_NOT_SAVED");
    state.runId = started.runId;
  }
  const map = actions(kind);
  const stopAt = Math.min(state.cursor + SYNC_BATCH_CATEGORIES, state.categories.length);
  for (; state.cursor < stopAt;) {
    const category = state.categories[state.cursor];
    const rows = await tuliproxJson(env, map.items, category.id);
    const count = await saveCategoryAndItems(env, kind, category, rows, state.startedAt);
    state.itemCount += count;
    state.completedCategories += 1;
    state.cursor += 1;
    // Persist the next category before beginning another one. This makes retries resumable.
    await putState(env, "sync:" + kind, state);
  }
  const done = state.cursor >= state.categories.length;
  if (done) await finishSync(env, state);
  else {
    await putState(env, "sync:" + kind, state);
    await env.DB.prepare("UPDATE catalog_sync_runs SET details=? WHERE id=?")
      .bind(JSON.stringify({ kind, categoryCount: state.categories.length, completedCategories: state.completedCategories, itemCount: state.itemCount, cursor: state.cursor }), Number(state.runId)).run();
  }
  return { ok: true, kind, runId: state.runId, done, nextCategory: done ? null : state.categories[state.cursor]?.name,
    completedCategories: state.completedCategories, categoryCount: state.categories.length, itemCount: state.itemCount };
}
async function refreshBatch(env, kind) {
  const lockKey = "sync_lock:" + kind;
  const owner = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO catalog_state (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at WHERE julianday(catalog_state.updated_at)<julianday('now','-2 minutes')"
  ).bind(lockKey, owner, now).run();
  const lock = await env.DB.prepare("SELECT value FROM catalog_state WHERE key=?").bind(lockKey).first();
  if (lock?.value !== owner) return { ok: false, busy: true, kind, message: "A catalogue sync batch is already running." };
  try {
    return await refreshBatchUnlocked(env, kind);
  } finally {
    await env.DB.prepare("DELETE FROM catalog_state WHERE key=? AND value=?").bind(lockKey, owner).run();
  }
}
async function d1PublicApi(url, env) {
  const p = url.pathname.split("/").filter(Boolean);
  if (p.length !== 4 || p[0] !== "api" || p[1] !== "v1" || !KINDS.has(p[2])) return null;
  const kind = p[2], ready = await getState(env, "catalog_ready:" + kind);
  if (!ready?.ready) return json({ ok: false, error: "catalogue_sync_pending", kind }, 503);
  if (p[3] === "categories") {
    const cacheKey = "public:v1:" + kind + ":" + ready.runId + ":categories";
    const cached = await env.CACHE.get(cacheKey, "json");
    if (cached) return json(cached, 200, { "cache-control": "public, max-age=300, s-maxage=900", "x-jokstream-cache": "HIT" });
    const result = await env.DB.prepare("SELECT category_id,category_name FROM catalog_categories WHERE media_type=? ORDER BY category_name COLLATE NOCASE")
      .bind(kind).all();
    const payload = { ok: true, kind, data: (result.results || []).map(row => ({ category_id: row.category_id, category_name: row.category_name })) };
    await env.CACHE.put(cacheKey, JSON.stringify(payload), { expirationTtl: 900 });
    return json(payload, 200, { "cache-control": "public, max-age=300, s-maxage=900", "x-jokstream-cache": "MISS" });
  }
  if (p[3] !== "items") return null;
  const page = Math.max(1, Math.min(100000, Number(url.searchParams.get("page") || 1)));
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
  const category = url.searchParams.get("category") || "";
  const query = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const cacheKey = "public:v1:" + kind + ":" + ready.runId + ":items:" + page + ":" + limit + ":" + encodeURIComponent(category) + ":" + encodeURIComponent(query.toLowerCase());
  const cached = await env.CACHE.get(cacheKey, "json");
  if (cached) return json(cached, 200, { "cache-control": "public, max-age=60, s-maxage=180", "x-jokstream-cache": "HIT" });
  const where = ["media_type=?"], binds = [kind];
  if (category) { where.push("category_id=?"); binds.push(category); }
  if (query) { where.push("name LIKE ?"); binds.push("%" + query + "%"); }
  const clause = where.join(" AND ");
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM catalog_streams WHERE " + clause).bind(...binds).first();
  const rows = await env.DB.prepare("SELECT stream_id,name,category_id,stream_icon,epg_channel_id,added,container_extension FROM catalog_streams WHERE " + clause + " ORDER BY name COLLATE NOCASE LIMIT ? OFFSET ?")
    .bind(...binds, limit, (page - 1) * limit).all();
  const payload = { ok: true, kind, page, limit, total: count?.total || 0, pages: Math.ceil((count?.total || 0) / limit),
    items: (rows.results || []).map(row => ({ stream_id: row.stream_id, name: row.name, category_id: row.category_id,
      stream_icon: row.stream_icon ? new URL(row.stream_icon, url.origin).toString() : null, epg_channel_id: row.epg_channel_id, added: row.added, container_extension: row.container_extension })) };
  await env.CACHE.put(cacheKey, JSON.stringify(payload), { expirationTtl: 180 });
  return json(payload, 200, { "cache-control": "public, max-age=60, s-maxage=180", "x-jokstream-cache": "MISS" });
}
async function proxyStream(request, env, url) {
  const c = credentials(env);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[0] !== "stream" || !KINDS.has(parts[1])) return json({ ok: false, error: "invalid_stream_path" }, 400);
  const fileParts = parts[2].split(".");
  if (fileParts.length !== 2) return json({ ok: false, error: "invalid_stream_path" }, 400);
  const id = fileParts[0], ext = fileParts[1];
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || !["ts", "m3u8", "mp4", "mkv", "avi"].includes(ext))
    return json({ ok: false, error: "unsupported_stream_identifier" }, 400);
  const route = parts[1] === "live" ? "live" : parts[1] === "movie" ? "movie" : "series";
  const target = new URL(c.base + "/" + route + "/" + encodeURIComponent(c.username) + "/" + encodeURIComponent(c.password) + "/" + id + "." + ext);
  const headers = new Headers();
  ["range", "if-range", "user-agent", "accept"].forEach(name => { const value = request.headers.get(name); if (value) headers.set(name, value); });
  const upstream = await fetch(target, { method: request.method, headers, redirect: "follow" });
  const out = new Headers();
  ["content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag"].forEach(name => {
    const value = upstream.headers.get(name); if (value) out.set(name, value);
  });
  for (const [name, value] of Object.entries(CORS_HEADERS)) out.set(name, value);
  out.set("cache-control", "no-store");
  out.set("x-content-type-options", "nosniff");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
async function proxyResource(request, env, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 4 || parts[0] !== "resource" || parts[1] !== "live" || parts[3] !== "logo")
    return json({ ok: false, error: "invalid_resource_path" }, 400);
  const id = parts[2];
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return json({ ok: false, error: "invalid_resource_identifier" }, 400);
  const c = credentials(env);
  const target = new URL(c.base + "/resource/live/" + encodeURIComponent(c.username) + "/" +
    encodeURIComponent(c.password) + "/" + id + "/logo");
  const headers = new Headers();
  const accept = request.headers.get("accept");
  if (accept) headers.set("accept", accept);
  headers.set("user-agent", "JOKSTREAM-Engine/1.1");
  const upstream = await fetch(target, { method: request.method === "HEAD" ? "HEAD" : "GET", headers, redirect: "follow" });
  const out = new Headers();
  for (const [name, value] of Object.entries(CORS_HEADERS)) out.set(name, value);
  for (const name of ["content-type", "content-length", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  out.set("cache-control", upstream.ok ? "public, max-age=86400, s-maxage=604800" : "no-store");
  out.set("x-content-type-options", "nosniff");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
async function health(env) {
  const d1 = await env.DB.prepare("SELECT 1 AS ok").first();
  const ready = {};
  for (const kind of KINDS) ready[kind] = await getState(env, "catalog_ready:" + kind);
  return { ok: true, service: "JOKSTREAM Cloudflare Engine", upstream_configured: Boolean(env.TULIPROX_BASE_URL && env.TULIPROX_USERNAME && env.TULIPROX_PASSWORD),
    storage: { d1: d1?.ok === 1, kv: Boolean(env.CACHE), r2: Boolean(env.ARCHIVE) }, catalogues: ready };
}
async function runScheduledLiveSync(env) {
  const state = await getState(env, "sync:live");
  const ready = await getState(env, "catalog_ready:live");
  if ((!state || state.done) && ready?.ready) {
    const completedAt = Date.parse(ready.completedAt || "");
    if (Number.isFinite(completedAt) && Date.now() - completedAt < 24 * 60 * 60 * 1000) {
      return { skipped: true, reason: "catalogue_fresh", itemCount: ready.itemCount || 0 };
    }
  }
  return await refreshBatch(env, "live");
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const result = await runScheduledLiveSync(env);
        console.log("scheduled_live_sync", JSON.stringify(result));
      } catch (error) {
        console.error("scheduled_live_sync_failed", String(error?.message || error));
      }
    })());
  },
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    const url = new URL(request.url), requestId = crypto.randomUUID();
    if (url.pathname === "/health" || url.pathname === "/api/v1/health") {
      try { return json({ ...(await health(env)), request_id: requestId }); }
      catch { return json({ ok: false, error: "storage_unavailable", request_id: requestId }, 503); }
    }
    if (url.pathname.startsWith("/resource/")) {
      try { return await proxyResource(request, env, url); }
      catch { return json({ ok: false, error: "resource_unavailable", request_id: requestId }, 502); }
    }
    if (url.pathname.startsWith("/stream/")) {
      try { return await proxyStream(request, env, url); }
      catch (error) {
        const status = error?.message === "TULIPROX_NOT_CONFIGURED" ? 503 : 502;
        return json({ ok: false, error: status === 503 ? "upstream_not_configured" : "upstream_unavailable", request_id: requestId }, status);
      }
    }
    if (url.pathname === "/internal/refresh" && request.method === "POST") {
      if (!env.ENGINE_ADMIN_TOKEN || request.headers.get("authorization") !== "Bearer " + env.ENGINE_ADMIN_TOKEN)
        return json({ ok: false, error: "unauthorized", request_id: requestId }, 401);
      const kind = url.searchParams.get("kind") || "live";
      if (!KINDS.has(kind)) return json({ ok: false, error: "invalid_media_type", request_id: requestId }, 400);
      try { return json({ ...(await refreshBatch(env, kind)), request_id: requestId }); }
      catch (error) {
        const safe = error?.message === "TULIPROX_NOT_CONFIGURED" ? "upstream_not_configured" :
          String(error?.message || "").startsWith("TULIPROX_HTTP_") ? error.message : "catalogue_refresh_failed";
        return json({ ok: false, error: safe, request_id: requestId }, safe === "upstream_not_configured" ? 503 : 502);
      }
    }
    try {
      const response = await d1PublicApi(url, env);
      if (response) return response;
    } catch { return json({ ok: false, error: "catalogue_query_failed", request_id: requestId }, 503); }
    return json({ ok: false, error: "not_found", request_id: requestId }, 404);
  }
};
