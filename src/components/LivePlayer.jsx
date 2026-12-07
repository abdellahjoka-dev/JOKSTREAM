import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import './LivePlayer.css';

/**
 * Live-TV player.
 * Uses the server-side FFmpeg HLS gateway for browser and iPhone compatibility.
 * The browser never connects directly to the provider or internal gateway.
 */
export default function LivePlayer({ channel, onStatus }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('Preparing HLS live stream…');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;
    let disposed = false;

    const report = message => {
      if (disposed) return;
      setStatus(message);
      onStatus?.(message);
    };

    const cleanup = () => {
      const hls = hlsRef.current;
      hlsRef.current = null;
      if (hls) {
        try { hls.stopLoad(); } catch {}
        try { hls.detachMedia(); } catch {}
        try { hls.destroy(); } catch {}
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };

    const onPlaying = () => report('Playing live');
    const onWaiting = () => report('Buffering live stream…');
    const onStalled = () => report('Live stream is waiting for data…');
    const onVideoError = () => {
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
        const response = await fetch(
          '/api/live/hls-ticket/' + encodeURIComponent(channel.id),
          { method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store' }
        );
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          throw new Error('HLS ticket HTTP ' + response.status + (detail ? ': ' + detail.slice(0, 180) : ''));
        }
        const ticket = await response.json();
        if (disposed) return;
        if (!ticket?.url || !ticket.url.startsWith('/api/live/hls/')) {
          throw new Error('The HLS gateway returned an invalid playback URL.');
        }

        report('Connecting to HLS stream…');
        const nativeHls = video.canPlayType('application/vnd.apple.mpegurl');
        if (nativeHls) {
          video.src = ticket.url;
          video.load();
          report('HLS ready — press Play to start live TV.');
          return;
        }

        if (!Hls.isSupported()) {
          throw new Error('This browser does not support native HLS or Media Source Extensions.');
        }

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
          if (!disposed) hls.loadSource(ticket.url);
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!disposed) report('HLS ready — press Play to start live TV.');
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (disposed || !data?.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            report('HLS network interrupted — retrying…');
            try { hls.startLoad(); } catch {}
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            report('Recovering HLS media playback…');
            try { hls.recoverMediaError(); } catch {}
          } else {
            report('HLS playback failed: ' + (data.details || data.type || 'unknown error') + '.');
            try { hls.destroy(); } catch {}
            if (hlsRef.current === hls) hlsRef.current = null;
          }
        });
        hls.attachMedia(video);
      } catch (error) {
        report('Live playback setup failed: ' + (error?.message || 'unknown error') + '.');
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
    </div>
  );
}
