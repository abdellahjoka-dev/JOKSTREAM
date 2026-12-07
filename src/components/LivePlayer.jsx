import React, { useEffect, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import './LivePlayer.css';

const LIVE_HLS_ORIGIN = 'https://vistora-live-hls.abdonarjah.workers.dev';

/**
 * Native-HLS browsers (iPhone/iPad/Safari) use the free TS packaging Worker.
 * Other browsers keep the existing protected MPEG-TS relay as a compatibility
 * path. The original video/audio codecs are passed through unchanged.
 */
export default function LivePlayer({ channel, onStatus }) {
  const videoRef = useRef(null);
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

    const cleanupMpegts = () => {
      const engine = mpegtsRef.current;
      mpegtsRef.current = null;
      if (!engine) return;
      try { engine.pause(); } catch {}
      try { engine.unload(); } catch {}
      try { engine.detachMediaElement(); } catch {}
      try { engine.destroy(); } catch {}
    };

    const resetVideo = () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };

    const cleanup = () => {
      cleanupMpegts();
      resetVideo();
    };

    const startMpegtsFallback = reason => {
      if (disposed || fallbackStarted) return;
      fallbackStarted = true;
      mode = 'mpegts';
      cleanupMpegts();
      resetVideo();

      if (!mpegts.isSupported()) {
        report('Live playback is not supported by this browser.');
        return;
      }

      const streamPath = '/api/live/stream/' + encodeURIComponent(channel.id) + '.ts';
      const streamUrl = new URL(streamPath, window.location.origin).toString();
      report(reason || 'Connecting to the live stream…');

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
        const parts = [type, detail, info?.code, info?.msg]
          .filter(Boolean)
          .map(String);
        report('Live stream issue: ' + (parts.join(' / ') || 'please retry') + '.');
      });
      engine.on(mpegts.Events.LOADING_COMPLETE, () => {
        if (!disposed) report('The live stream has ended. Please retry.');
      });

      try {
        engine.attachMediaElement(video);
        engine.load();
        engine.play().catch(() => {
          if (!disposed) report('Live stream ready — press Play to start.');
        });
      } catch {
        report('Could not start this live stream. Please retry.');
      }
    };

    const onPlaying = () => report('Playing live');
    const onWaiting = () => report('Buffering live stream…');
    const onStalled = () => report('Reconnecting to live stream…');
    const onVideoError = () => {
      if (mode === 'packaged-hls') {
        startMpegtsFallback('Switching to the compatible live stream…');
        return;
      }
      if (mode === 'mpegts') {
        const error = video.error;
        report('Live playback interrupted' + (error ? ' (code ' + error.code + ')' : '') + '. Please retry.');
      }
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

    const start = () => {
      const supportsNativeHls = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
      if (supportsNativeHls) {
        mode = 'packaged-hls';
        const playlist = LIVE_HLS_ORIGIN + '/live/' +
          encodeURIComponent(channel.id) + '/index.m3u8';
        video.src = playlist;
        video.load();
        report('Live stream ready — press Play to start.');
        return;
      }

      startMpegtsFallback('Connecting to the live stream…');
    };

    start();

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
          <span aria-hidden="true">↻</span>
          Retry channel
        </button>
      </div>
    </div>
  );
}
