import http from 'node:http';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PORT = Number(process.env.PORT || 10000);
const UPSTREAM = String(process.env.UPSTREAM_API || 'https://jokstream-live-test-api.abdonarjah.workers.dev').replace(/\/$/, '');
const ALLOWED_ORIGINS = new Set([
  process.env.ALLOWED_ORIGIN || 'https://jokstream-live-isolated-lab.onrender.com'
]);
const MAX_STREAMS = 3;
const MAX_RECONNECTS = 6;
let activeStreams = 0;

function cors(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Accept-Ranges, Content-Range');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, service: 'JOKSTREAM isolated AAC test relay', upstream: new URL(UPSTREAM).host, ffmpeg: true, activeStreams, maxStreams: MAX_STREAMS, reconnects: MAX_RECONNECTS }));
  }
  if (req.method !== 'GET' || !ALLOWED_ORIGINS.has(req.headers.origin)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Forbidden');
  }
  const match = req.url.match(/^\/audio\/live\/(\d+)\.ts$/);
  if (!match) { res.writeHead(404); return res.end('Not found'); }
  if (activeStreams >= MAX_STREAMS) {
    res.writeHead(503, { 'Retry-After': '5', 'Content-Type': 'text/plain' }); return res.end('Isolated AAC relay is at its test concurrency limit');
  }

  const id = match[1];
  console.log('[isolated-relay] incoming stream request', { id, origin: req.headers.origin, activeStreams });
  activeStreams++;
  let closed = false;
  let child = null;
  let controller = null;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    closed = true;
    activeStreams = Math.max(0, activeStreams - 1);
    if (controller) controller.abort();
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  };
  res.on('close', () => { if (!res.writableEnded) release(); });
  req.on('aborted', release);

  let reconnects = 0;
  let attempt = 0;
  let totalOutputBytes = 0;
  try {
    while (!closed && !res.destroyed && reconnects <= MAX_RECONNECTS) {
      attempt++;
      const attemptController = new AbortController();
      controller = attemptController;
      let upstream;
      try {
        upstream = await fetch(UPSTREAM + '/stream/live/' + id + '.ts', {
          headers: { Accept: '*/*' },
          signal: attemptController.signal
        });
      } catch (error) {
        if (closed) break;
        console.error('[isolated-relay] upstream fetch failed', { id, attempt, error: error?.message || String(error) });
        reconnects++;
        if (reconnects > MAX_RECONNECTS) break;
        await sleep(Math.min(1000 * reconnects, 5000));
        continue;
      }

      console.log('[isolated-relay] upstream response', { id, attempt, status: upstream.status, contentType: upstream.headers.get('content-type') || '' });
      if (!upstream.ok || !upstream.body) {
        try { await upstream.body?.cancel(); } catch {}
        if (closed) break;
        reconnects++;
        if (reconnects > MAX_RECONNECTS) break;
        await sleep(Math.min(1000 * reconnects, 5000));
        continue;
      }

      child = spawn('ffmpeg', [
        '-hide_banner', '-loglevel', 'warning',
        '-fflags', '+discardcorrupt',
        '-i', 'pipe:0',
        '-map', '0:v:0?', '-map', '0:a:0?',
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000',
        '-mpegts_flags', '+resend_headers',
        '-muxdelay', '0', '-muxpreload', '0',
        '-f', 'mpegts', 'pipe:1'
      ], { stdio: ['pipe', 'pipe', 'pipe'] });

      let stderr = '';
      let attemptOutputBytes = 0;
      let upstreamEnded = false;
      let upstreamError = '';
      child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-1800); });
      child.stdout.on('data', chunk => { attemptOutputBytes += chunk.length; totalOutputBytes += chunk.length; });
      child.stdin.on('error', error => {
        if (!attemptController.signal.aborted && error?.code !== 'EPIPE') console.error('[isolated-relay] ffmpeg input error', { id, attempt, error: error?.message || error });
      });
      child.stdout.on('error', error => {
        if (!res.destroyed && error?.code !== 'EPIPE') console.error('[isolated-relay] ffmpeg output error', { id, attempt, error: error?.message || error });
      });
      child.on('error', error => {
        console.error('[isolated-relay] ffmpeg process error', { id, attempt, error: error?.message || String(error) });
      });

      if (!res.headersSent) {
        res.writeHead(200, {
          'Content-Type': 'video/mp2t',
          'Cache-Control': 'no-store, no-transform',
          'X-Content-Type-Options': 'nosniff'
        });
      }
      child.stdout.pipe(res, { end: false });
      const inputPipeline = pipeline(Readable.fromWeb(upstream.body), child.stdin)
        .then(() => { upstreamEnded = true; console.warn('[isolated-relay] upstream ended', { id, attempt }); })
        .catch(error => {
          upstreamError = error?.message || String(error);
          if (!attemptController.signal.aborted && error?.code !== 'EPIPE') console.error('[isolated-relay] upstream pipeline failed', { id, attempt, code: error?.code || '', error: upstreamError });
        });

      const result = await new Promise(resolve => {
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      attemptController.abort();
      await Promise.race([inputPipeline, sleep(300)]);
      child.stdout.unpipe(res);
      child = null;
      if (controller === attemptController) controller = null;
      console.warn('[isolated-relay] ffmpeg session ended', {
        id, attempt, code: result.code, signal: result.signal || '', upstreamEnded,
        upstreamError, outputBytes: attemptOutputBytes, totalOutputBytes, stderr
      });

      if (closed || res.destroyed) break;
      reconnects++;
      if (reconnects > MAX_RECONNECTS) break;
      console.warn('[isolated-relay] reconnect scheduled', { id, reconnect: reconnects, maxReconnects: MAX_RECONNECTS });
      await sleep(Math.min(1000 * reconnects, 5000));
    }

    if (!res.destroyed && !res.writableEnded) {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      if (totalOutputBytes === 0) res.end('AAC relay could not establish a stable upstream stream');
      else res.end();
    }
    if (reconnects > MAX_RECONNECTS) console.error('[isolated-relay] reconnect limit reached', { id, attempts: attempt, totalOutputBytes });
  } catch (error) {
    console.error('[isolated-relay] request failed', { id, error: error?.message || String(error) });
    if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Isolated AAC relay error'); }
    else if (!res.destroyed && !res.writableEnded) res.end();
  } finally {
    release();
  }
});

server.listen(PORT, '0.0.0.0', () => console.log('JOKSTREAM isolated AAC relay listening on ' + PORT));
