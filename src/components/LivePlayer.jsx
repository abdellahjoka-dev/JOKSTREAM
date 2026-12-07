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

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;

    let disposed = false;
    let mode = 'starting';
    let fallbackStarted = false;

    const report = message => {
      if (disposed) return;
      setStatus(message);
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
        const response = await fetch(
          '/api/live/hls-ticket/' + encodeURIComponent(channel.id),
          { method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store' }
        );
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          throw new Error('HLS ticket HTTP ' + response.status +
            (detail ? ': ' + detail.slice(0, 140) : ''));
        }

        const ticket = await response.json();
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
          startMpegtsFallback('HLS failed (' + (data.details || data.type || 'unknown error') + ').');
        });
        hls.attachMedia(video);
      } catch (error) {
        if (!disposed) {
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
    </div>
  );
}
