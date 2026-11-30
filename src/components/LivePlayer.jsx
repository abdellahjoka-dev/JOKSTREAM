import React, { useEffect, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import './LivePlayer.css';

const API = 'https://jokstream-api.abdonarjah.workers.dev';

/**
 * Dedicated live-TV player for the current Tuliprox MPEG-TS endpoint.
 * A short Range preflight checks the exact browser -> Worker -> Tuliprox
 * route before mpegts.js opens its long-lived streaming request.
 */
export default function LivePlayer({ channel, onStatus }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('Preparing live stream…');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;
    let disposed = false;
    let diagnosticBusy = false;
    const url = API + '/stream/live/' + encodeURIComponent(channel.id) + '.ts';

    const report = message => {
      if (disposed) return;
      setStatus(message);
      onStatus?.(message);
    };
    const cleanup = () => {
      const engine = engineRef.current;
      engineRef.current = null;
      if (!engine) return;
      try { engine.pause(); } catch {}
      try { engine.unload(); } catch {}
      try { engine.detachMediaElement(); } catch {}
      try { engine.destroy(); } catch {}
    };

    // Read only one small response chunk. Never buffer or download the live stream.
    const inspectWorkerPath = async label => {
      if (diagnosticBusy || disposed) return null;
      diagnosticBusy = true;
      let reader;
      try {
        const response = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'video/mp2t,video/*;q=0.9,*/*', Range: 'bytes=0-2047' },
          cache: 'no-store',
          signal: AbortSignal.timeout(12000)
        });
        const upstreamStatus = response.headers.get('X-JokStream-Upstream-Status');
        const proxyResult = response.headers.get('X-JokStream-Proxy-Result');
        const upstreamHost = response.headers.get('X-JokStream-Upstream-Final-Host');
        const retries = response.headers.get('X-JokStream-Retry-Attempts');
        const contentType = response.headers.get('Content-Type') || 'unknown content type';
        let bodyHint = '';
        let bytes = 0;

        if (!response.ok) {
          const raw = await response.text().catch(() => '');
          try {
            const data = JSON.parse(raw);
            bodyHint = data.error || data.message || data.stage || '';
          } catch {
            bodyHint = raw.slice(0, 180).replace(/https?:\/\/\S+/gi, '[URL]').replace(/[\r\n]+/g, ' ');
          }
        } else if (response.body?.getReader) {
          reader = response.body.getReader();
          const part = await reader.read();
          bytes = part.value?.byteLength || 0;
        }

        const details = [
          label + ': HTTP ' + response.status,
          upstreamStatus ? 'upstream HTTP ' + upstreamStatus : '',
          proxyResult ? 'proxy=' + proxyResult : '',
          upstreamHost ? 'host=' + upstreamHost : '',
          retries ? 'retries=' + retries : '',
          'type=' + contentType,
          response.ok ? 'sample=' + bytes + ' bytes' : '',
          bodyHint ? 'detail=' + bodyHint : ''
        ].filter(Boolean).join(' · ');

        if (!response.ok) {
          report('Stream path diagnostic — ' + details);
          return false;
        }
        if (contentType.toLowerCase().includes('application/json')) {
          report('Stream path returned JSON instead of video — ' + details);
          return false;
        }
        if (reader && bytes === 0) {
          report('Worker responded successfully but returned no video bytes — ' + details);
          return false;
        }
        report('Stream path is reachable — ' + details + '. Starting player…');
        return true;
      } catch (error) {
        report('Browser-to-Worker request failed during ' + label + ': ' +
          (error?.name === 'TimeoutError' ? '12-second timeout' : (error?.message || 'network error')) + '.');
        return false;
      } finally {
        try { await reader?.cancel(); } catch {}
        diagnosticBusy = false;
      }
    };

    const onPlaying = () => report('Playing live');
    const onWaiting = () => report('Buffering live stream…');
    const onStalled = () => report('Stream stalled while waiting for data.');
    const onVideoError = () => {
      const e = video.error;
      report('Browser video error' + (e ? ' (code ' + e.code + ')' : '') + '.');
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onStalled);
    video.addEventListener('error', onVideoError);

    cleanup();
    video.removeAttribute('src');
    video.load();

    const start = async () => {
      if (!mpegts.isSupported()) {
        report('This browser does not support Media Source Extensions required for MPEG-TS.');
        return;
      }

      const reachable = await inspectWorkerPath('Browser → Worker → Tuliprox');
      if (!reachable || disposed) return;

      const engine = mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url },
        {
          enableWorker: true,
          enableStashBuffer: true,
          stashInitialSize: 128,
          liveBufferLatencyChasing: true,
          liveBufferLatencyMaxLatency: 12,
          liveBufferLatencyMinRemain: 2
        }
      );
      engineRef.current = engine;
      let errorDiagnosed = false;
      engine.on(mpegts.Events.ERROR, (type, detail, info) => {
        if (disposed || engineRef.current !== engine) return;
        const parts = [type, detail, info?.code, info?.msg].filter(Boolean).map(String);
        report('MPEG-TS error: ' + (parts.join(' / ') || 'unknown error') +
          '. Checking the actual HTTP response…');
        if (!errorDiagnosed) {
          errorDiagnosed = true;
          inspectWorkerPath('Post-error route check');
        }
      });
      engine.on(mpegts.Events.LOADING_COMPLETE, () => {
        if (!disposed) report('The stream ended or the server closed the connection.');
      });
      engine.on(mpegts.Events.MEDIA_INFO, info => {
        if (!disposed) {
          const tracks = [info?.videoCodec, info?.audioCodec].filter(Boolean).join(' + ');
          report(tracks ? 'Stream data received (' + tracks + '); waiting for playback…' : 'Stream data received; waiting for playback…');
        }
      });
      try {
        engine.attachMediaElement(video);
        engine.load();
        engine.play().catch(err => {
          if (!disposed) report('Playback could not start: ' + (err?.message || 'tap Play on the video controls.'));
        });
      } catch (err) {
        report('Could not initialize MPEG-TS: ' + (err?.message || 'unknown error') + '.');
      }
    };

    report('Checking the live stream route…');
    start();

    return () => {
      disposed = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onStalled);
      video.removeEventListener('error', onVideoError);
      cleanup();
      video.removeAttribute('src');
      video.load();
    };
  }, [channel?.id, attempt, channel?.name, onStatus]);

  return (
    <div className="jok-live-player">
      <video ref={videoRef} controls playsInline autoPlay preload="none" />
      <div className="jok-live-player-actions">
        <span role="status">{status}</span>
        <button type="button" onClick={() => setAttempt(value => value + 1)}>
          <span aria-hidden="true">↻</span> Retry channel
        </button>
      </div>
    </div>
  );
}
