import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";

const PORT = Number(process.env.PORT || 10000);
const FFMPEG = process.env.FFMPEG_PATH || "/usr/bin/ffmpeg";
const LIVE_GATEWAY_URL = String(process.env.LIVE_GATEWAY_URL || "").replace(/\/+$/, "");
const LIVE_CHILD_TOKEN = process.env.LIVE_CHILD_TOKEN || "";
const HLS_SERVICE_TOKEN = process.env.HLS_SERVICE_TOKEN || "";
const SIGNING_SECRET = process.env.STREAM_SIGNING_SECRET || randomBytes(32).toString("hex");
const AUDIO_CODEC = process.env.HLS_AUDIO_CODEC === "copy" ? "copy" : "aac";
const VIDEO_CODEC = process.env.HLS_VIDEO_CODEC === "libx264" ? "libx264" : "copy";
const SEGMENT_SECONDS = Math.max(2, Math.min(8, Number(process.env.HLS_SEGMENT_SECONDS) || 4));
const MAX_SESSIONS = Math.max(1, Math.min(4, Number(process.env.MAX_HLS_SESSIONS) || 2));
const TICKET_TTL = 12 * 60 * 60;
const sessions = new Map();
const starting = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(value));
}
function authorized(req) {
  const value = req.headers.authorization || "";
  const expected = "Bearer " + HLS_SERVICE_TOKEN;
  const a = Buffer.from(value), b = Buffer.from(expected);
  return Boolean(HLS_SERVICE_TOKEN && a.length === b.length && timingSafeEqual(a, b));
}
function issueTicket(id) {
  const expires = Math.floor(Date.now() / 1000) + TICKET_TTL;
  const payload = Buffer.from([id, "hls-aac", "ts", String(expires)].join("|")).toString("base64url");
  const signature = createHmac("sha256", SIGNING_SECRET).update(payload).digest("base64url");
  return { token: payload + "." + signature, expiresAt: new Date(expires * 1000).toISOString() };
}
function verifyTicket(id, url) {
  const token = url.searchParams.get("token") || "";
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;
  const expected = createHmac("sha256", SIGNING_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const [ticketId, mode, ext, expiryText] = Buffer.from(payload, "base64url").toString().split("|");
    const expiry = Number(expiryText), now = Math.floor(Date.now() / 1000);
    return ticketId === id && mode === "hls-aac" && ext === "ts" && Number.isFinite(expiry) && expiry > now && expiry <= now + TICKET_TTL + 60;
  } catch { return false; }
}
async function cleanup(session) {
  if (!session || session.cleaned) return;
  session.cleaned = true;
  clearTimeout(session.cleanupTimer);
  try { session.controller.abort(); } catch {}
  try { session.input?.destroy(); } catch {}
  try { session.ffmpeg?.kill("SIGTERM"); } catch {}
  await sleep(250);
  try { session.ffmpeg?.kill("SIGKILL"); } catch {}
  sessions.delete(session.key);
  await fs.promises.rm(session.dir, { recursive: true, force: true }).catch(() => {});
}
function touch(session) {
  session.lastAccess = Date.now();
  clearTimeout(session.cleanupTimer);
  session.cleanupTimer = setTimeout(() => {
    if (Date.now() - session.lastAccess >= 45000) void cleanup(session);
  }, 46000);
  session.cleanupTimer.unref?.();
}
async function startSession(id) {
  if (!LIVE_GATEWAY_URL || !LIVE_CHILD_TOKEN) throw Object.assign(new Error("Live child gateway is not configured"), { status: 503 });
  if (!fs.existsSync(FFMPEG)) throw Object.assign(new Error("FFmpeg binary is unavailable"), { status: 503 });
  const key = id;
  const existing = sessions.get(key);
  if (existing && !existing.cleaned && !existing.ended) { touch(existing); return existing; }
  if (existing && !existing.cleaned) await cleanup(existing);

  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "vistora-hls-"));
  const playlistPath = path.join(dir, "index.m3u8");
  const controller = new AbortController();
  const sourceUrl = new URL("/stream/" + encodeURIComponent(id), LIVE_GATEWAY_URL);
  let upstream;
  try {
    upstream = await fetch(sourceUrl, {
      headers: { authorization: "Bearer " + LIVE_CHILD_TOKEN, accept: "*/*" },
      redirect: "follow",
      signal: controller.signal
    });
  } catch (error) {
    await fs.promises.rm(dir, { recursive: true, force: true });
    throw Object.assign(new Error("Live child gateway request failed: " + error.message), { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    const status = upstream.status || 502;
    try { await upstream.body?.cancel(); } catch {}
    await fs.promises.rm(dir, { recursive: true, force: true });
    throw Object.assign(new Error("Live child gateway returned HTTP " + status), { status });
  }

  const args = [
    "-hide_banner", "-loglevel", "warning",
    "-analyzeduration", "5000000", "-probesize", "5000000",
    "-fflags", "+genpts+discardcorrupt", "-i", "pipe:0",
    "-map", "0:v:0?", "-map", "0:a:0?",
    "-c:v", VIDEO_CODEC,
    ...(VIDEO_CODEC === "libx264" ? ["-preset", "veryfast", "-tune", "zerolatency", "-profile:v", "baseline", "-level", "3.1", "-pix_fmt", "yuv420p", "-crf", "25"] : []),
    "-c:a", AUDIO_CODEC,
    ...(AUDIO_CODEC === "aac" ? ["-profile:a", "aac_low", "-b:a", "128k", "-ac", "2", "-ar", "48000"] : []),
    "-max_interleave_delta", "0",
    "-f", "hls", "-hls_time", String(SEGMENT_SECONDS),
    "-hls_list_size", "8",
    "-hls_flags", "delete_segments+append_list+omit_endlist+independent_segments",
    "-hls_segment_filename", path.join(dir, "seg-%06d.ts"),
    playlistPath
  ];
  const ffmpeg = spawn(FFMPEG, args, { stdio: ["pipe", "ignore", "pipe"] });
  const session = {
    key, id, dir, playlistPath, controller, ffmpeg,
    input: Readable.fromWeb(upstream.body),
    startedAt: Date.now(), lastAccess: Date.now(),
    stderr: "", ended: false, failed: null, cleaned: false
  };
  sessions.set(key, session);
  session.input.on("error", error => { if (!session.cleaned) session.failed = error.message; });
  ffmpeg.stdin.on("error", error => { if (!session.cleaned) session.failed = error.message; });
  ffmpeg.stderr.on("data", chunk => { session.stderr = (session.stderr + String(chunk || "")).slice(-1800); });
  ffmpeg.on("error", error => { session.failed = error.message; });
  ffmpeg.on("exit", code => {
    session.ended = true;
    if (code !== 0 && !session.cleaned) console.error("HLS_FFMPEG_EXIT", JSON.stringify({ channel: id, code, detail: session.stderr.slice(-500) }));
    const timer = setTimeout(() => { if (!session.cleaned) void cleanup(session); }, 5000);
    timer.unref?.();
  });
  session.input.pipe(ffmpeg.stdin);
  touch(session);
  return session;
}
async function getSession(id) {
  const active = sessions.get(id);
  if (active && !active.cleaned && !active.ended) { touch(active); return active; }
  if (starting.has(id)) return starting.get(id);
  if (sessions.size + starting.size >= MAX_SESSIONS) throw Object.assign(new Error("HLS transcoder capacity is busy; try again shortly"), { status: 503 });
  const pending = startSession(id);
  starting.set(id, pending);
  try { return await pending; }
  finally { if (starting.get(id) === pending) starting.delete(id); }
}
async function waitReady(session) {
  const deadline = Date.now() + 18000;
  while (Date.now() < deadline) {
    if (session.failed) throw Object.assign(new Error("FFmpeg HLS failed: " + session.failed + " " + session.stderr.slice(-350)), { status: 502 });
    try {
      const names = await fs.promises.readdir(session.dir);
      if (names.includes("index.m3u8") && names.some(name => /^seg-[0-9]{6}\.ts$/.test(name))) return;
    } catch {}
    if (session.ended) throw Object.assign(new Error("FFmpeg ended before producing HLS segments: " + session.stderr.slice(-350)), { status: 502 });
    await sleep(250);
  }
  throw Object.assign(new Error("HLS conversion startup timed out"), { status: 504 });
}
async function handleHls(req, res, id, fileName, url) {
  if (!verifyTicket(id, url)) return json(res, 403, { error: "stream_ticket_invalid_or_expired" });
  let session = sessions.get(id);
  try {
    if (fileName === "index.m3u8") {
      if (!session || session.cleaned || session.ended) session = await getSession(id);
      await waitReady(session);
      touch(session);
      const manifest = await fs.promises.readFile(session.playlistPath, "utf8");
      const token = url.searchParams.get("token") || "";
      const rewritten = manifest.split(/\r?\n/).map(line => {
        const value = line.trim();
        if (!value || value.startsWith("#")) return line;
        const segment = path.basename(value);
        if (!/^seg-[0-9]{6}\.ts$/.test(segment)) return line;
        return "/api/live/hls/" + id + "/" + segment + "?ext=ts&token=" + encodeURIComponent(token);
      }).join("\n");
      res.writeHead(200, {
        "content-type": "application/vnd.apple.mpegurl",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
      });
      return res.end(rewritten);
    }
    if (!/^seg-[0-9]{6}\.ts$/.test(fileName)) return json(res, 404, { error: "segment_not_found" });
    if (!session || session.cleaned) return json(res, 404, { error: "hls_session_expired" });
    const file = path.join(session.dir, fileName);
    let stat;
    try { stat = await fs.promises.stat(file); } catch { return json(res, 404, { error: "segment_not_ready" }); }
    touch(session);
    res.writeHead(200, {
      "content-type": "video/mp2t",
      "content-length": stat.size,
      "cache-control": "no-store",
      "accept-ranges": "none",
      "x-content-type-options": "nosniff"
    });
    if (req.method === "HEAD") return res.end();
    const source = fs.createReadStream(file);
    source.on("error", error => { if (!res.destroyed) res.destroy(error); });
    return source.pipe(res);
  } catch (error) {
    const status = Number(error?.status) || 502;
    if (!res.headersSent) json(res, status, { error: "hls_transcode_failed", detail: String(error?.message || error).slice(0, 500) });
    if (session && !session.cleaned && (status === 502 || status === 504)) void cleanup(session);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "method_not_allowed" });
  if (!authorized(req)) return json(res, 401, { error: "unauthorized" });

  if (url.pathname === "/api/health") {
    return json(res, 200, {
      ok: true, service: "VISTORA HLS Gateway",
      liveGatewayConfigured: Boolean(LIVE_GATEWAY_URL && LIVE_CHILD_TOKEN),
      ffmpegAvailable: fs.existsSync(FFMPEG),
      audioCodec: AUDIO_CODEC, videoCodec: VIDEO_CODEC,
      activeSessions: sessions.size, maxSessions: MAX_SESSIONS
    });
  }

  const ticket = url.pathname.match(/^\/api\/stream-ticket\/([0-9]{1,12})$/);
  if (ticket) {
    const id = ticket[1];
    const { token, expiresAt } = issueTicket(id);
    return json(res, 200, { token, expiresAt, mode: "hls-aac" });
  }

  const hls = url.pathname.match(/^\/stream-hls\/([0-9]{1,12})\/(index\.m3u8|seg-[0-9]{6}\.ts)$/);
  if (hls) return handleHls(req, res, hls[1], hls[2], url);

  return json(res, 404, { error: "not_found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("VISTORA HLS gateway listening on " + PORT);
  console.log("FFmpeg available: " + fs.existsSync(FFMPEG));
  console.log("Live child gateway configured: " + Boolean(LIVE_GATEWAY_URL && LIVE_CHILD_TOKEN));
});
