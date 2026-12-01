import http from 'node:http';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PORT = Number(process.env.PORT || 10000);
const UPSTREAM = 'https://jokstream-api.abdonarjah.workers.dev';
const ALLOWED_ORIGINS = new Set([
  'https://jokstream-site.onrender.com',
  'https://jokstream-live-lab.onrender.com',
  'https://jokstream-player-lab.onrender.com'
]);
const MAX_STREAMS = 4;
let activeStreams = 0;

function cors(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Accept-Ranges, Content-Range');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, service: 'JOKSTREAM audio compatibility relay', ffmpeg: true, activeStreams, maxStreams: MAX_STREAMS }));
  }
  if (req.method !== 'GET' || !ALLOWED_ORIGINS.has(req.headers.origin)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Forbidden');
  }
  const match = req.url.match(/^\/audio\/live\/(\d+)\.ts$/);
  if (!match) { res.writeHead(404); return res.end('Not found'); }
  if (activeStreams >= MAX_STREAMS) {
    res.writeHead(503, { 'Retry-After': '5', 'Content-Type': 'text/plain' }); return res.end('Audio relay is at its test concurrency limit');
  }

  console.log('[relay] incoming stream request', { id: match[1], origin: req.headers.origin, activeStreams });
  activeStreams++;
  let released = false;
  let child;
  const controller = new AbortController();
  const release = () => {
    if (released) return;
    released = true;
    activeStreams = Math.max(0, activeStreams - 1);
    controller.abort();
    if (child && child.exitCode === null) child.kill('SIGTERM');
  };
  res.on('close', () => { if (!res.writableEnded) release(); });
  req.on('aborted', release);

  try {
    const upstream = await fetch(UPSTREAM + '/stream/live/' + match[1] + '.ts', {
      headers: { Accept: '*/*' },
      signal: controller.signal
    });
    console.log('[relay] upstream response', { id: match[1], status: upstream.status, contentType: upstream.headers.get('content-type') || '' });
    if (!upstream.ok || !upstream.body) {
      const detail = upstream.status + ' ' + upstream.statusText;
      console.error('[relay] upstream rejected stream', { id: match[1], detail });
      res.writeHead(upstream.status || 502, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('Upstream stream unavailable: ' + detail);
      release();
      return;
    }

    child = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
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
    let outputBytes = 0;
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-1800); });
    child.stdout.on('data', chunk => { outputBytes += chunk.length; });
    child.stdin.on('error', error => {
      if (!controller.signal.aborted && error?.code !== 'EPIPE') {
        console.error('FFmpeg input error:', error?.message || error);
      }
    });
    child.stdout.on('error', error => {
      if (!res.destroyed && error?.code !== 'EPIPE') {
        console.error('FFmpeg output error:', error?.message || error);
      }
    });
    child.on('error', error => {
      console.error('[relay] ffmpeg process error', { id: match[1], error: error?.message || String(error) });
      if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('FFmpeg start failed'); }
      release();
    });
    child.on('close', code => {
      console.log('[relay] ffmpeg closed', { id: match[1], code, outputBytes, stderr });
      if (code !== 0 && !res.writableEnded) {
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end();
      }
      release();
    });

    res.writeHead(200, {
      'Content-Type': 'video/mp2t',
      'Cache-Control': 'no-store, no-transform',
      'X-Content-Type-Options': 'nosniff'
    });
    child.stdout.pipe(res);
    const upstreamStream = Readable.fromWeb(upstream.body);
    pipeline(upstreamStream, child.stdin).catch(error => {
      if (!controller.signal.aborted && error?.code !== 'EPIPE') {
        console.error('[relay] upstream pipeline failed', { id: match[1], error: error?.message || String(error) });
        console.error('Upstream-to-FFmpeg pipeline error:', error?.message || error);
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        if (!res.destroyed && !res.writableEnded) res.end();
      }
    });
  } catch (error) {
    console.error('[relay] request failed', { id: match[1], error: error?.message || String(error) });
    if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Audio relay error'); }
    release();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('JOKSTREAM audio relay listening on ' + PORT);
});
