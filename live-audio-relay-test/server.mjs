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
const REPORT_ADMIN_KEY = String(process.env.REPORT_ADMIN_KEY || '');
const reportSessions = new Map();
let activeStreams = 0;

function cors(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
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
  const reportUrl = new URL(req.url, 'http://localhost');
  if (reportUrl.pathname === '/diagnostics/report' && req.method === 'POST') {
    if (!ALLOWED_ORIGINS.has(req.headers.origin)) { res.writeHead(403); return res.end('Forbidden'); }
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 12000) { res.writeHead(413); return res.end('Report too large'); } }
    let body; try { body = JSON.parse(raw || '{}'); } catch { res.writeHead(400); return res.end('Invalid JSON'); }
    const share = String(body.shareKey || ''), sid = String(body.sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!/^[a-zA-Z0-9_-]{24,100}$/.test(share) || sid.length < 8) { res.writeHead(400); return res.end('Invalid report token'); }
    const key = share + ':' + sid, old = reportSessions.get(key) || {}, now = Date.now();
    const num = v => Number.isFinite(Number(v)) ? Number(v) : null;
    const row = { ...old, sessionId: sid, channel: String(body.channel || '').slice(0, 100), mode: String(body.mode || 'ts').slice(0, 8), device: String(body.device || '').slice(0, 40), browser: String(body.browser || '').slice(0, 40), os: String(body.os || '').slice(0, 40), network: String(body.network || '').slice(0, 20), downlink: num(body.downlink), rtt: num(body.rtt), startupMs: num(body.startupMs), playRatio: num(body.playRatio), rebufferCount: num(body.rebufferCount) || 0, bufferAvg: num(body.bufferAvg), bufferMin: num(body.bufferMin), playingSeconds: num(body.playingSeconds) || 0, bufferingSeconds: num(body.bufferingSeconds) || 0, recoveryAttempts: num(body.recoveryAttempts) || 0, recoverySuccesses: num(body.recoverySuccesses) || 0, error: String(body.error || '').slice(0, 180), firstSeen: old.firstSeen || now, lastSeen: now, active: body.event !== 'end' };
    reportSessions.set(key, row);
    for (const [k, v] of reportSessions) if (now - v.lastSeen > 2 * 60 * 60 * 1000) reportSessions.delete(k);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ ok: true }));
  }
  if (reportUrl.pathname === '/diagnostics/reports/data' && req.method === 'GET') {
    if (!REPORT_ADMIN_KEY || reportUrl.searchParams.get('key') !== REPORT_ADMIN_KEY) { res.writeHead(401); return res.end('Unauthorized'); }
    const share = reportUrl.searchParams.get('share') || '', now = Date.now();
    const sessions = [...reportSessions.entries()].filter(([k]) => !share || k.startsWith(share + ':')).map(([,v]) => v).filter(x => x && now - x.lastSeen < 2 * 60 * 60 * 1000).sort((a,b) => b.lastSeen - a.lastSeen);
    const active = sessions.filter(x => x.active && now - x.lastSeen < 45000);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ ok: true, activeViewers: active.length, totalSessions: sessions.length, sessions }));
  }
  if (reportUrl.pathname === '/diagnostics/reports' && req.method === 'GET') {
    if (!REPORT_ADMIN_KEY || reportUrl.searchParams.get('key') !== REPORT_ADMIN_KEY) { res.writeHead(401, { 'Content-Type': 'text/plain' }); return res.end('Unauthorized'); }
    const share = reportUrl.searchParams.get('share') || '';
    const dataUrl = '/diagnostics/reports/data?key=' + encodeURIComponent(REPORT_ADMIN_KEY) + '&share=' + encodeURIComponent(share);
    const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>JOKSTREAM Test Reports</title><style>body{margin:0;padding:18px;background:#090a08;color:#eee;font:14px system-ui}h1{color:#f0d15a}#count{font-size:30px;font-weight:800}article{padding:12px;margin:10px 0;border:1px solid #55451b;border-radius:10px;background:#14150f}small{color:#aaa}b{color:#f0d15a}</style><h1>JOKSTREAM · iPhone Live Test</h1><div>Active viewers</div><div id="count">0</div><div id="sessions"></div><script>async function refresh(){try{const r=await fetch(' + JSON.stringify(dataUrl) + ',{cache:"no-store"});const d=await r.json();document.getElementById("count").textContent=d.activeViewers+" / "+d.totalSessions+" sessions";document.getElementById("sessions").innerHTML=d.sessions.map(s=>"<article><b>"+(s.channel||"Channel")+"</b><p>"+(s.device||"Device")+" · "+(s.browser||"Browser")+" · "+(s.os||"")+"</p><p>Playback "+(s.playRatio??"—")+"% · Startup "+(s.startupMs==null?"—":(s.startupMs/1000).toFixed(1)+"s")+" · Rebuffers "+s.rebufferCount+"</p><p>Buffer avg "+(s.bufferAvg??"—")+"s · min "+(s.bufferMin??"—")+"s · Playing "+s.playingSeconds+"s · Buffering "+s.bufferingSeconds+"s</p><p>Network "+(s.network||"—")+" · "+(s.downlink??"—")+" Mbps · RTT "+(s.rtt??"—")+"ms · Recoveries "+s.recoverySuccesses+"/"+s.recoveryAttempts+"</p><small>Last update "+new Date(s.lastSeen).toLocaleTimeString()+" · "+(s.active?"ACTIVE":"ENDED")+(s.error?" · "+s.error:"")+"</small></article>").join("")||"<p>Waiting for the viewer to open the link…</p>"}catch(e){document.getElementById("sessions").textContent="Report refresh failed: "+e.message}}refresh();setInterval(refresh,5000);</script>';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(html);
  }
  if (req.method !== 'GET' || !ALLOWED_ORIGINS.has(req.headers.origin)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Forbidden');
  }
  const hlsTestMatch = req.url.match(/^\/diagnostics\/hls\/(\d+)$/);
  if (req.method === 'GET' && hlsTestMatch) {
    if (!ALLOWED_ORIGINS.has(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ diagnostic: true, error: 'Origin not allowed' }));
    }
    const id = hlsTestMatch[1];
    const startedAt = Date.now();
    const fetchBoundedText = async (url, maxBytes = 256 * 1024) => {
      const started = Date.now();
      const response = await fetch(url, {
        headers: { Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*' },
        signal: AbortSignal.timeout(12000),
        redirect: 'follow'
      });
      const reader = response.body?.getReader();
      let bytes = new Uint8Array(0);
      if (reader) {
        try {
          while (bytes.length < maxBytes) {
            const { value, done } = await reader.read();
            if (done) break;
            const next = new Uint8Array(Math.min(maxBytes, bytes.length + value.length));
            next.set(bytes.subarray(0, next.length));
            next.set(value.subarray(0, Math.max(0, next.length - bytes.length)), bytes.length);
            bytes = next;
            if (bytes.length >= maxBytes) break;
          }
        } finally {
          try { await reader.cancel(); } catch {}
        }
      }
      return {
        response, text: new TextDecoder().decode(bytes), bytesRead: bytes.length,
        elapsedMs: Date.now() - started
      };
    };
    try {
      const manifestUrl = UPSTREAM + '/stream/live/' + id + '.m3u8';
      const first = await fetchBoundedText(manifestUrl);
      const manifest = {
        url: first.response.url || manifestUrl,
        status: first.response.status,
        contentType: first.response.headers.get('content-type') || 'not provided',
        elapsedMs: first.elapsedMs,
        bytesRead: first.bytesRead,
        valid: first.text.trimStart().startsWith('#EXTM3U'),
        resourceCount: 0,
        playlistType: 'unknown'
      };
      let segment = { status: 'NOT TESTED', contentType: '—', bytesRead: 0, elapsedMs: null, urlType: '—', error: 'No valid HLS media URI found.' };
      let playlistText = first.text;
      let playlistBase = first.response.url || manifestUrl;
      if (manifest.valid) {
        let lines = playlistText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        manifest.playlistType = lines.some(line => line.startsWith('#EXT-X-STREAM-INF')) ? 'master' : 'media';
        let resource = lines.find(line => !line.startsWith('#'));
        manifest.resourceCount = lines.filter(line => !line.startsWith('#')).length;
        if (resource && /\.m3u8(?:[?#]|$)/i.test(resource)) {
          const variantUrl = new URL(resource, playlistBase).toString();
          const variant = await fetchBoundedText(variantUrl);
          if (variant.response.ok && variant.text.trimStart().startsWith('#EXTM3U')) {
            playlistText = variant.text;
            playlistBase = variant.response.url || variantUrl;
            lines = playlistText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
            resource = lines.find(line => !line.startsWith('#'));
            manifest.variantStatus = variant.response.status;
            manifest.variantContentType = variant.response.headers.get('content-type') || 'not provided';
            manifest.variantElapsedMs = variant.elapsedMs;
            manifest.resourceCount = lines.filter(line => !line.startsWith('#')).length;
            manifest.playlistType = 'variant media';
          } else {
            segment = { status: variant.response.status, contentType: variant.response.headers.get('content-type') || 'not provided', bytesRead: variant.bytesRead, elapsedMs: variant.elapsedMs, urlType: 'variant playlist', error: 'Master playlist variant did not return a valid HLS playlist.' };
          }
        }
        if (resource && segment.status === 'NOT TESTED') {
          const resourceUrl = new URL(resource, playlistBase).toString();
          const segmentStarted = Date.now();
          const segmentResponse = await fetch(resourceUrl, {
            headers: { Accept: '*/*', Range: 'bytes=0-187' },
            signal: AbortSignal.timeout(10000),
            redirect: 'follow'
          });
          let bytesRead = 0;
          if (segmentResponse.body) {
            const reader = segmentResponse.body.getReader();
            try {
              const { value } = await reader.read();
              bytesRead = value?.length || 0;
            } finally {
              try { await reader.cancel(); } catch {}
            }
          }
          segment = {
            status: segmentResponse.status,
            contentType: segmentResponse.headers.get('content-type') || 'not provided',
            bytesRead,
            elapsedMs: Date.now() - segmentStarted,
            urlType: /\.m3u8(?:[?#]|$)/i.test(resource) ? 'playlist' : 'media segment',
            error: segmentResponse.ok ? '' : 'First media resource returned a non-2xx response.'
          };
        }
      } else {
        segment.error = 'Skipped because the upstream response was not a valid #EXTM3U playlist.';
      }
      const result = {
        diagnostic: true,
        channel: { stream_id: id },
        proxy: 'jokstream-live-test-audio relay diagnostic endpoint',
        upstream: UPSTREAM,
        elapsedMs: Date.now() - startedAt,
        manifest,
        segment,
        summary: !first.response.ok
          ? 'The test Worker did not return a successful HLS manifest. Check manifest HTTP status.'
          : !manifest.valid
            ? 'The .m3u8 route did not return an HLS playlist. It may be missing or returning TS/HTML/JSON instead.'
            : segment.status === 'NOT TESTED'
              ? 'Manifest is valid, but no first media resource could be tested.'
              : (segment.status >= 200 && segment.status < 300)
                ? 'Manifest and first media resource responded successfully. This confirms proxy-side reachability, not full iPhone playback.'
                : 'Manifest loaded, but the first media resource failed. Inspect its HTTP status and content type.'
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(JSON.stringify(result));
    } catch (error) {
      const result = { diagnostic: true, channel: { stream_id: id }, elapsedMs: Date.now() - startedAt, error: error?.message || String(error), summary: 'The relay could not complete the HLS proxy test. This may be an upstream, timeout, DNS, or network failure.' };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(JSON.stringify(result));
    }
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
