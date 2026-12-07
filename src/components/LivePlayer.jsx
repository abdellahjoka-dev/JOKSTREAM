import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import './LivePlayer.css';

/**
 * Live-TV player.
 * Prefer the FFmpeg HLS gateway when configured, then fall back to the
 * existing live MPEG-TS relay so a missing HLS runtime does not blank Live.
 */
export default function LivePlayer({ channel, onStatus }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const mpegtsRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('Preparing live stream…');
  const [diagnostics, setDiagnostics] = useState([]);
  const [copyState, setCopyState] = useState('Copy test report');

  const addDiagnostic = entry => {
    const item = { time: new Date().toISOString(), ...entry };
    setDiagnostics(items => [...items, item].slice(-60));
  };

  const copyDiagnosticReport = async () => {
    const report = {
      app: 'VISTORA live playback diagnostic',
      capturedAt: new Date().toISOString(),
      pageOrigin: window.location.origin,
      channel: { id: channel?.id ?? null, name: channel?.name ?? channel?.title ?? null },
      playerStatus: status,
      userAgent: navigator.userAgent,
      events: diagnostics
    };
    const value = JSON.stringify(report, null, 2);
    try {
      await navigator.clipboard.writeText(value);
      setCopyState('Copied ✓');
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      setCopyState(copied ? 'Copied ✓' : 'Copy failed — select report');
    }
    window.setTimeout(() => setCopyState('Copy test report'), 2500);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;

    setDiagnostics([]);
    setCopyState('Copy test report');
    let disposed = false;
    let mode = 'starting';
    let fallbackStarted = false;

    const record = (stage, details = {}) => {
      if (disposed) return;
      addDiagnostic({ stage, ...details });
    };

    const report = message => {
      if (disposed) return;
      setStatus(message);
      record('player-status', { message });
      onStatus?.(message);
    };

    const cleanupHls = () => {
      const hls = hlsRef.current;
      hlsRef.current = null;
      if (hls) {
        try { hls.stopLoad(); } catch {}
        try { hls.detachMedia(); } catch {}
        try { hls.destroy(); } catch {}
      }
    };

    const cleanupMpegts = () => {
      const engine = mpegtsRef.current;
      mpegtsRef.current = null;
      if (engine) {
        try { engine.pause(); } catch {}
        try { engine.unload(); } catch {}
        try { engine.detachMediaElement(); } catch {}
        try { engine.destroy(); } catch {}
      }
    };

    const resetVideo = () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };

    const cleanup = () => {
      cleanupHls();
      cleanupMpegts();
      resetVideo();
    };

    const startMpegtsFallback = reason => {
      if (disposed || fallbackStarted) return;
      fallbackStarted = true;
      mode = 'mpegts';
      cleanupHls();
      resetVideo();

      if (!mpegts.isSupported()) {
        report((reason ? reason + ' ' : '') +
          'The fallback MPEG-TS player is not supported by this browser.');
        return;
      }

      const streamUrl = new URL(
        '/api/live/stream/' + encodeURIComponent(channel.id) + '.ts',
        window.location.origin
      ).toString();

      report('HLS is unavailable; trying the direct live relay…');
      record('mpegts-fallback-start', { reason: reason || 'No reason supplied', streamPath: '/api/live/stream/' + encodeURIComponent(channel.id) + '.ts' });
      // A lightweight HEAD probe checks the same Pages -> child -> master route without downloading video.
      const probeController = new AbortController();
      const probeTimer = window.setTimeout(() => probeController.abort(), 8000);
      fetch(streamUrl, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: probeController.signal })
        .then(response => record('mpegts-route-head-probe', {
          httpStatus: response.status,
          ok: response.ok,
          contentType: response.headers.get('content-type'),
          contentLength: response.headers.get('content-length'),
          transport: response.headers.get('x-proxy-transport'),
          cfRay: response.headers.get('cf-ray')
        }))
        .catch(error => record('mpegts-route-head-probe-failed', { error: error?.name || 'Error', message: error?.message || String(error) }))
        .finally(() => window.clearTimeout(probeTimer));
      const engine = mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url: streamUrl },
        {
          enableWorker: false,
          enableStashBuffer: true,
          stashInitialSize: 512 * 1024,
          lazyLoad: false,
          liveBufferLatencyChasing: true,
          liveBufferLatencyMaxLatency: 25,
          liveBufferLatencyMinRemain: 5,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 60,
          autoCleanupMinBackwardDuration: 30
        }
      );
      mpegtsRef.current = engine;

      engine.on(mpegts.Events.ERROR, (type, detail, info) => {
        if (disposed || mpegtsRef.current !== engine) return;
        const parts = [type, detail, info?.code, info?.msg].filter(Boolean).map(String);
        record('mpegts-error', { type: String(type), detail: String(detail), code: info?.code ?? null, message: info?.msg ?? null });
        report('MPEG-TS fallback error: ' + (parts.join(' / ') || 'unknown error') + '.');
      });
      engine.on(mpegts.Events.LOADING_COMPLETE, () => {
        if (!disposed) report('The live stream ended or the relay closed the connection.');
      });
      engine.on(mpegts.Events.MEDIA_INFO, info => {
        if (disposed) return;
        const tracks = [info?.videoCodec, info?.audioCodec].filter(Boolean).join(' + ');
        report(tracks
          ? 'Live data received (' + tracks + '); waiting for playback…'
          : 'Live data received; waiting for playback…');
      });

      try {
        engine.attachMediaElement(video);
        engine.load();
        engine.play().catch(error => {
          if (!disposed) report('Tap Play to start live video and sound: ' +
            (error?.message || 'use the video controls.'));
        });
      } catch (error) {
        report('Could not initialize the MPEG-TS fallback: ' +
          (error?.message || 'unknown error') + '.');
      }
    };

    const onPlaying = () => report('Playing live');
    const onWaiting = () => report('Buffering live stream…');
    const onStalled = () => report('Live stream is waiting for data…');
    const onVideoError = () => {
      if (mode === 'hls') {
        startMpegtsFallback('HLS playback failed.');
        return;
      }
      const error = video.error;
      report('Browser video error' + (error ? ' (code ' + error.code + ')' : '') + '.');
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onStalled);
    video.addEventListener('error', onVideoError);
    cleanup();
    video.muted = false;
    video.playsInline = true;
    video.autoplay = false;
    video.preload = 'metadata';

    const start = async () => {
      report('Requesting secure HLS stream ticket…');
      try {
        const ticketPath = '/api/live/hls-ticket/' + encodeURIComponent(channel.id);
        const response = await fetch(ticketPath, {
          method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store'
        });
        record('hls-ticket-response', {
          path: ticketPath,
          httpStatus: response.status,
          ok: response.ok,
          contentType: response.headers.get('content-type'),
          cfRay: response.headers.get('cf-ray')
        });
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          record('hls-ticket-error-body', { body: detail.slice(0, 300) });
          throw new Error('HLS ticket HTTP ' + response.status +
            (detail ? ': ' + detail.slice(0, 140) : ''));
        }

        const ticket = await response.json();
        record('hls-ticket-json', { hasUrl: Boolean(ticket?.url), ticketError: ticket?.error || null });
        if (disposed) return;
        if (!ticket?.url || !ticket.url.startsWith('/api/live/hls/')) {
          throw new Error('The HLS gateway returned an invalid playback URL.');
        }

        const nativeHls = video.canPlayType('application/vnd.apple.mpegurl');
        if (nativeHls) {
          mode = 'hls';
          video.src = new URL(ticket.url, window.location.origin).toString();
          video.load();
          report('HLS ready — press Play to start live TV.');
          return;
        }

        if (!Hls.isSupported()) {
          throw new Error('This browser does not support HLS playback.');
        }

        mode = 'hls';
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 8,
          maxBufferLength: 30,
          backBufferLength: 30,
          manifestLoadingTimeOut: 20000,
          manifestLoadingMaxRetry: 4,
          levelLoadingTimeOut: 20000,
          fragLoadingTimeOut: 30000,
          fragLoadingMaxRetry: 6
        });
        hlsRef.current = hls;
        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (!disposed && hlsRef.current === hls) hls.loadSource(
            new URL(ticket.url, window.location.origin).toString()
          );
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!disposed) report('HLS ready — press Play to start live TV.');
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (disposed || hlsRef.current !== hls || !data?.fatal) return;
          record('hls-fatal-error', { type: data.type || null, details: data.details || null, responseCode: data.response?.code || null, responseText: data.response?.text ? String(data.response.text).slice(0, 240) : null });
          startMpegtsFallback('HLS failed (' + (data.details || data.type || 'unknown error') + ').');
        });
        hls.attachMedia(video);
      } catch (error) {
        if (!disposed) {
          record('hls-setup-failed', { error: error?.name || 'Error', message: error?.message || String(error) });
          startMpegtsFallback('HLS setup failed: ' +
            (error?.message || 'unknown error') + '.');
        }
      }
    };

    void start();

    return () => {
      disposed = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onStalled);
      video.removeEventListener('error', onVideoError);
      cleanup();
    };
  }, [channel?.id, attempt, onStatus]);

  return (
    <div className="jok-live-player">
      <video ref={videoRef} controls playsInline preload="metadata" />
      <div className="jok-live-player-actions">
        <span role="status">{status}</span>
        <button type="button" onClick={() => setAttempt(value => value + 1)}>
          <span aria-hidden="true">↻</span> Retry channel
        </button>
      </div>
      <section className="jok-live-diagnostics" aria-label="Temporary playback diagnostics">
        <div className="jok-live-diagnostics-heading">
          <strong>LIVE CONNECTION TEST</strong>
          <span>{diagnostics.length} events</span>
          <button type="button" onClick={copyDiagnosticReport}>{copyState}</button>
        </div>
        <p>Run one channel test, then copy this report and send it here. No provider passwords or access tokens are included.</p>
        <div className="jok-live-diagnostics-log" aria-live="polite">
          {diagnostics.slice(-8).map((item, index) => (
            <div className="jok-live-diagnostics-entry" key={item.time + '-' + index}>
              <time>{new Date(item.time).toLocaleTimeString()}</time>
              <b>{item.stage}</b>
              <span>{item.message || item.httpStatus || item.error || item.details || ''}</span>
            </div>
          ))}
          {!diagnostics.length && <span>Waiting for a playback attempt…</span>}
        </div>
      </section>
    </div>
  );
}
